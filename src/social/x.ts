import type { PublishContext, PublishResult } from "./types";
import { caption, sleep } from "./types";

const UPLOAD = "https://api.x.com/2/media/upload";
const TWEETS = "https://api.x.com/2/tweets";
const CHUNK = 4 * 1024 * 1024;

export async function publish(ctx: PublishContext): Promise<PublishResult> {
  const key = ctx.video.variants.landscape;
  const head = await ctx.env.VIDEOS.head(key);
  if (!head) throw new Error("landscape variant is missing from R2");

  const total = head.size;

  const init = await fetch(`${UPLOAD}/initialize`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${ctx.accessToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      media_type: "video/mp4",
      total_bytes: total,
      media_category: "tweet_video",
    }),
  });

  const initData = (await init.json()) as {
    data?: { id?: string };
    errors?: Array<{ message?: string }>;
  };

  const mediaId = initData.data?.id;
  if (!init.ok || !mediaId) {
    throw new Error(initData.errors?.[0]?.message ?? `X media init returned ${init.status}`);
  }

  let index = 0;
  for (let offset = 0; offset < total; offset += CHUNK) {
    const length = Math.min(CHUNK, total - offset);
    const part = await ctx.env.VIDEOS.get(key, { range: { offset, length } });
    if (!part) throw new Error("could not read a chunk from R2");

    const bytes = new Uint8Array(await part.arrayBuffer());

    const form = new FormData();
    form.append("media", new Blob([bytes], { type: "application/octet-stream" }), "chunk.bin");
    form.append("segment_index", String(index));

    const res = await fetch(`${UPLOAD}/${mediaId}/append`, {
      method: "POST",
      headers: { authorization: `Bearer ${ctx.accessToken}` },
      body: form,
    });

    if (!res.ok) throw new Error(`X chunk ${index} failed with ${res.status}`);
    index += 1;
  }

  const finalize = await fetch(`${UPLOAD}/${mediaId}/finalize`, {
    method: "POST",
    headers: { authorization: `Bearer ${ctx.accessToken}` },
  });
  if (!finalize.ok) throw new Error(`X finalize failed with ${finalize.status}`);

  for (let attempt = 0; attempt < 20; attempt += 1) {
    const status = await fetch(`${UPLOAD}?media_id=${mediaId}`, {
      headers: { authorization: `Bearer ${ctx.accessToken}` },
    });
    const data = (await status.json()) as {
      data?: { processing_info?: { state?: string; error?: { message?: string } } };
    };

    const state = data.data?.processing_info?.state;
    if (!state || state === "succeeded") break;
    if (state === "failed") {
      throw new Error(data.data?.processing_info?.error?.message ?? "X could not process the video");
    }

    await sleep(5000);
  }

  const tweet = await fetch(TWEETS, {
    method: "POST",
    headers: {
      authorization: `Bearer ${ctx.accessToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      text: caption(ctx).slice(0, 280),
      media: { media_ids: [mediaId] },
    }),
  });

  const tweetData = (await tweet.json()) as { data?: { id?: string }; detail?: string };
  if (!tweet.ok || !tweetData.data?.id) {
    throw new Error(tweetData.detail ?? `X tweet returned ${tweet.status}`);
  }

  return { id: tweetData.data.id, url: `https://x.com/i/status/${tweetData.data.id}` };
}
