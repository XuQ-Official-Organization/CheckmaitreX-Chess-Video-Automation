#!/usr/bin/env python3
"""Upload the rendered videos straight to the platforms from the runner.

No object storage is involved: the MP4s exist only on the GitHub Actions
runner and are discarded when the job ends.
"""

import json
import sys
import time
from pathlib import Path

import requests

GRAPH = "https://graph.facebook.com/v27.0"
TIKTOK = "https://open.tiktokapis.com/v2"
X_UPLOAD = "https://api.x.com/2/media/upload"
X_TWEETS = "https://api.x.com/2/tweets"
YT_UPLOAD = "https://www.googleapis.com/upload/youtube/v3/videos"

X_CHUNK = 4 * 1024 * 1024
TIKTOK_CHUNK = 10 * 1024 * 1024


def caption(video):
    return f"{video['title']}\n\n{video['subtitle']}\n\n#chess #chessvideo #AIgenerated"


def fail(message):
    raise RuntimeError(message)


# ---------------------------------------------------------------------------
# Facebook — direct multipart upload, no public URL needed
# ---------------------------------------------------------------------------


def publish_facebook(account, video, path):
    page_id = account.get("external_id") or (account.get("extra") or {}).get("pageId")
    if not page_id:
        fail("no Facebook Page id stored")

    with open(path, "rb") as handle:
        response = requests.post(
            f"{GRAPH}/{page_id}/videos",
            data={
                "description": caption(video),
                "access_token": account["access_token"],
            },
            files={"source": ("video.mp4", handle, "video/mp4")},
            timeout=900,
        )

    data = response.json()
    if response.status_code >= 400 or "id" not in data:
        fail((data.get("error") or {}).get("message", f"Facebook returned {response.status_code}"))

    return {"id": data["id"], "url": f"https://www.facebook.com/{data['id']}"}


# ---------------------------------------------------------------------------
# Instagram Reels — direct resumable upload to Meta (no public media URL)
# Requires Facebook Login for Business with Instagram publishing permissions.
# ---------------------------------------------------------------------------


def publish_instagram(account, video, path):
    instagram_id = account.get("external_id") or (account.get("extra") or {}).get("instagramUserId")
    if not instagram_id:
        fail("no Instagram professional account id stored")

    size = Path(path).stat().st_size
    token = account["access_token"]

    # 1) Create a resumable Reel container.
    create = requests.post(
        f"{GRAPH}/{instagram_id}/media",
        data={
            "media_type": "REELS",
            "upload_type": "resumable",
            "caption": caption(video)[:2200],
            "share_to_feed": "true",
            "access_token": token,
        },
        timeout=120,
    )
    created = create.json()
    container_id = created.get("id")
    if create.status_code >= 400 or not container_id:
        error = (created.get("error") or {}).get("message")
        fail(error or f"Instagram container creation returned HTTP {create.status_code}")

    # 2) Send the MP4 bytes directly from the GitHub Actions runner.
    # Meta documents this rupload path; no public URL or object storage is used.
    upload_uri = f"https://rupload.facebook.com/ig-api-upload/v27.0/{container_id}"
    with open(path, "rb") as handle:
        upload = requests.post(
            upload_uri,
            data=handle,
            headers={
                "authorization": f"OAuth {token}",
                "offset": "0",
                "file_size": str(size),
                "content-type": "application/octet-stream",
            },
            timeout=1800,
        )

    try:
        uploaded = upload.json()
    except ValueError:
        uploaded = {}
    if upload.status_code >= 400 or uploaded.get("success") is not True:
        debug = uploaded.get("debug_info") or {}
        fail(debug.get("message") or uploaded.get("message") or f"Instagram direct upload returned HTTP {upload.status_code}")

    # 3) Wait for Meta to finish processing before publishing.
    status_data = {}
    for attempt in range(5):
        status = requests.get(
            f"{GRAPH}/{container_id}",
            params={"fields": "status_code,status", "access_token": token},
            timeout=60,
        )
        status_data = status.json()
        if status.status_code >= 400 or status_data.get("error"):
            fail((status_data.get("error") or {}).get("message", f"Instagram status check returned HTTP {status.status_code}"))
        state = status_data.get("status_code")
        if state == "FINISHED":
            break
        if state in ("ERROR", "EXPIRED"):
            fail(f"Instagram container processing ended with {state}: {status_data.get('status', '')}")
        if attempt < 4:
            time.sleep(60)
    else:
        fail(f"Instagram container did not reach FINISHED within five minutes: {status_data.get('status_code', 'unknown')}")

    # 4) Publish the finished Reel.
    published = requests.post(
        f"{GRAPH}/{instagram_id}/media_publish",
        data={"creation_id": container_id, "access_token": token},
        timeout=120,
    )
    published_data = published.json()
    media_id = published_data.get("id")
    if published.status_code >= 400 or not media_id:
        error = (published_data.get("error") or {}).get("message")
        fail(error or f"Instagram publish returned HTTP {published.status_code}")

    # A permalink is useful for verification, but a read failure must not
    # turn a confirmed publish into a failed post record.
    permalink = None
    try:
        media = requests.get(
            f"{GRAPH}/{media_id}",
            params={"fields": "permalink", "access_token": token},
            timeout=60,
        )
        if media.ok:
            permalink = media.json().get("permalink")
    except requests.RequestException:
        pass

    return {"id": media_id, "url": permalink}


# ---------------------------------------------------------------------------
# TikTok — FILE_UPLOAD, chunked PUT to the upload_url it hands back
# ---------------------------------------------------------------------------


def publish_tiktok(account, video, path):
    size = Path(path).stat().st_size
    chunk = min(TIKTOK_CHUNK, size)
    count = max(1, -(-size // chunk))

    init = requests.post(
        f"{TIKTOK}/post/publish/video/init/",
        headers={
            "authorization": f"Bearer {account['access_token']}",
            "content-type": "application/json; charset=UTF-8",
        },
        json={
            "post_info": {
                "title": f"{video['title']} #chess"[:150],
                "privacy_level": "PUBLIC_TO_EVERYONE",
                "disable_comment": False,
                "disable_duet": False,
                "disable_stitch": False,
            },
            "source_info": {
                "source": "FILE_UPLOAD",
                "video_size": size,
                "chunk_size": chunk,
                "total_chunk_count": count,
            },
        },
        timeout=120,
    )

    payload = init.json()
    data = payload.get("data") or {}
    upload_url = data.get("upload_url")
    publish_id = data.get("publish_id")

    if init.status_code >= 400 or not upload_url:
        fail((payload.get("error") or {}).get("message", f"TikTok init returned {init.status_code}"))

    with open(path, "rb") as handle:
        for index in range(count):
            start = index * chunk
            blob = handle.read(chunk)
            end = start + len(blob) - 1
            put = requests.put(
                upload_url,
                data=blob,
                headers={
                    "content-type": "video/mp4",
                    "content-range": f"bytes {start}-{end}/{size}",
                },
                timeout=900,
            )
            if put.status_code >= 400:
                fail(f"TikTok chunk {index} failed with {put.status_code}")

    for _ in range(30):
        status = requests.post(
            f"{TIKTOK}/post/publish/status/fetch/",
            headers={
                "authorization": f"Bearer {account['access_token']}",
                "content-type": "application/json; charset=UTF-8",
            },
            json={"publish_id": publish_id},
            timeout=60,
        )
        state = (status.json().get("data") or {}).get("status")
        if state == "PUBLISH_COMPLETE":
            break
        if state == "FAILED":
            fail("TikTok could not publish the video")
        time.sleep(6)

    return {"id": publish_id, "url": "https://www.tiktok.com/"}


# ---------------------------------------------------------------------------
# X — chunked media upload, then a tweet
# ---------------------------------------------------------------------------


def publish_x(account, video, path):
    headers = {"authorization": f"Bearer {account['access_token']}"}
    size = Path(path).stat().st_size

    init = requests.post(
        f"{X_UPLOAD}/initialize",
        headers={**headers, "content-type": "application/json"},
        json={
            "media_type": "video/mp4",
            "total_bytes": size,
            "media_category": "tweet_video",
        },
        timeout=120,
    )

    media_id = (init.json().get("data") or {}).get("id")
    if init.status_code >= 400 or not media_id:
        fail(f"X media init returned {init.status_code}")

    with open(path, "rb") as handle:
        index = 0
        while True:
            blob = handle.read(X_CHUNK)
            if not blob:
                break
            append = requests.post(
                f"{X_UPLOAD}/{media_id}/append",
                headers=headers,
                files={"media": ("chunk.bin", blob, "application/octet-stream")},
                data={"segment_index": str(index)},
                timeout=900,
            )
            if append.status_code >= 400:
                fail(f"X chunk {index} failed with {append.status_code}")
            index += 1

    finalize = requests.post(f"{X_UPLOAD}/{media_id}/finalize", headers=headers, timeout=120)
    if finalize.status_code >= 400:
        fail(f"X finalize returned {finalize.status_code}")

    for _ in range(30):
        status = requests.get(f"{X_UPLOAD}?media_id={media_id}", headers=headers, timeout=60)
        info = (status.json().get("data") or {}).get("processing_info") or {}
        state = info.get("state")
        if state in (None, "succeeded"):
            break
        if state == "failed":
            fail((info.get("error") or {}).get("message", "X could not process the video"))
        time.sleep(5)

    tweet = requests.post(
        X_TWEETS,
        headers={**headers, "content-type": "application/json"},
        json={"text": caption(video), "media": {"media_ids": [media_id]}},
        timeout=120,
    )

    tweet_data = tweet.json().get("data") or {}
    if tweet.status_code >= 400 or not tweet_data.get("id"):
        fail(tweet.json().get("detail", f"X tweet returned {tweet.status_code}"))

    return {"id": tweet_data["id"], "url": f"https://x.com/i/status/{tweet_data['id']}"}


# ---------------------------------------------------------------------------
# YouTube — resumable upload straight from the file
# ---------------------------------------------------------------------------


def publish_youtube(account, video, path):
    size = Path(path).stat().st_size

    start = requests.post(
        f"{YT_UPLOAD}?uploadType=resumable&part=snippet,status",
        headers={
            "authorization": f"Bearer {account['access_token']}",
            "content-type": "application/json; charset=UTF-8",
            "x-upload-content-type": "video/mp4",
            "x-upload-content-length": str(size),
        },
        json={
            "snippet": {
                "title": video["title"][:100],
                "description": caption(video),
                "categoryId": "22",
            },
            "status": {
                "privacyStatus": "public",
                "selfDeclaredMadeForKids": False,
            },
        },
        timeout=120,
    )

    location = start.headers.get("location")
    if start.status_code >= 400 or not location:
        fail(f"YouTube upload init returned {start.status_code}")

    with open(path, "rb") as handle:
        put = requests.put(
            location,
            data=handle,
            headers={"content-type": "video/mp4", "content-length": str(size)},
            timeout=1800,
        )

    data = put.json()
    if put.status_code >= 400 or "id" not in data:
        fail((data.get("error") or {}).get("message", f"YouTube upload returned {put.status_code}"))

    return {"id": data["id"], "url": f"https://youtu.be/{data['id']}"}


PUBLISHERS = {
    "facebook": ("landscape", publish_facebook),
    "instagram": ("vertical", publish_instagram),
    "tiktok": ("verticalShort", publish_tiktok),
    "x": ("landscape", publish_x),
    "youtube": ("landscape", publish_youtube),
}


def main():
    result_path = Path(sys.argv[1] if len(sys.argv) > 1 else "result.json")
    accounts_path = Path(sys.argv[2] if len(sys.argv) > 2 else "accounts.json")
    video_path = Path(sys.argv[3] if len(sys.argv) > 3 else "video.json")

    result = json.loads(result_path.read_text())
    accounts = json.loads(accounts_path.read_text())
    video = json.loads(video_path.read_text())
    files = result.get("files") or {}

    posts = []
    for platform, (variant, publisher) in PUBLISHERS.items():
        account = accounts.get(platform)
        if not account:
            posts.append({"platform": platform, "status": "not_connected"})
            continue

        # TikTok Direct Post requires current creator settings, a user-selected
        # privacy level, and explicit consent for each post. This scheduled runner
        # has no compliant per-post confirmation UI, so fail closed until that
        # flow is implemented instead of silently choosing PUBLIC_TO_EVERYONE.
        if platform == "tiktok":
            posts.append({
                "platform": platform,
                "status": "skipped",
                "error": "TikTok Direct Post is paused until creator settings and explicit per-post consent are implemented.",
            })
            continue

        if account.get("refresh_error"):
            posts.append({
                "platform": platform,
                "status": "failed",
                "error": str(account["refresh_error"])[:500],
            })
            continue

        path = files.get(variant)
        if not path or not Path(path).exists():
            posts.append({
                "platform": platform,
                "status": "skipped",
                "error": f"{variant} variant missing",
            })
            continue

        try:
            out = publisher(account, video, path)
            posts.append({
                "platform": platform,
                "status": "posted",
                "platform_post_id": out["id"],
                "post_url": out.get("url"),
            })
        except Exception as exc:
            posts.append({
                "platform": platform,
                "status": "failed",
                "error": str(exc)[:500],
            })

    Path("posts.json").write_text(json.dumps(posts, indent=2))
    print(json.dumps(posts, indent=2))


if __name__ == "__main__":
    main()
