import type { PublishContext, PublishResult } from "./types";
import { sleep } from "./types";

const API = "https://open.tiktokapis.com/v2";

export async function publish(ctx: PublishContext): Promise<PublishResult> {
  const init = await fetch(`${API}/post/publish/video/init/`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${ctx.accessToken}`,
      "content-type": "application/json; charset=UTF-8",
    },
    body: JSON.stringify({
      post_info: {
        title: `${ctx.video.title} #chess`.slice(0, 150),
        privacy_level: "PUBLIC_TO_EVERYONE",
        disable_comment: false,
        disable_duet: false,
        disable_stitch: false,
        video_cover_timestamp_ms: 1000,
      },
      source_info: {
        source: "PULL_FROM_URL",
        video_url: ctx.mediaUrl,
      },
    }),
  });

  const data = (await init.json()) as {
    data?: { publish_id?: string };
    error?: { code?: string; message?: string };
  };

  const publishId = data.data?.publish_id;
  if (!init.ok || !publishId) {
    throw new Error(data.error?.message ?? `TikTok returned ${init.status}`);
  }

  for (let attempt = 0; attempt < 20; attempt += 1) {
    const status = await fetch(`${API}/post/publish/status/fetch/`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${ctx.accessToken}`,
        "content-type": "application/json; charset=UTF-8",
      },
      body: JSON.stringify({ publish_id: publishId }),
    });

    const state = (await status.json()) as {
      data?: { status?: string; fail_reason?: string };
    };

    const value = state.data?.status;
    if (value === "PUBLISH_COMPLETE") break;
    if (value === "FAILED") {
      throw new Error(state.data?.fail_reason ?? "TikTok could not publish the video");
    }

    await sleep(6000);
  }

  return { id: publishId, url: "https://www.tiktok.com/" };
}
