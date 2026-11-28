import type { PublishContext, PublishResult } from "./types";
import { caption, sleep } from "./types";

const GRAPH = "https://graph.facebook.com/v21.0";

export async function publish(ctx: PublishContext): Promise<PublishResult> {
  const igUserId = ctx.externalId;
  if (!igUserId) throw new Error("no Instagram business account id stored; reconnect");

  const create = await fetch(`${GRAPH}/${igUserId}/media`, {
    method: "POST",
    body: new URLSearchParams({
      media_type: "REELS",
      video_url: ctx.mediaUrl,
      caption: caption(ctx),
      share_to_feed: "true",
      access_token: ctx.accessToken,
    }),
  });

  const created = (await create.json()) as { id?: string; error?: { message?: string } };
  if (!create.ok || !created.id) {
    throw new Error(created.error?.message ?? `Instagram returned ${create.status}`);
  }

  await waitForContainer(ctx.accessToken, created.id);

  const publishRes = await fetch(`${GRAPH}/${igUserId}/media_publish`, {
    method: "POST",
    body: new URLSearchParams({
      creation_id: created.id,
      access_token: ctx.accessToken,
    }),
  });

  const published = (await publishRes.json()) as { id?: string; error?: { message?: string } };
  if (!publishRes.ok || !published.id) {
    throw new Error(published.error?.message ?? `Instagram publish returned ${publishRes.status}`);
  }

  return { id: published.id, url: `https://www.instagram.com/reel/${published.id}` };
}

async function waitForContainer(token: string, containerId: string): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const res = await fetch(
      `${GRAPH}/${containerId}?fields=status_code&access_token=${encodeURIComponent(token)}`,
    );
    const data = (await res.json()) as { status_code?: string };

    if (data.status_code === "FINISHED") return;
    if (data.status_code === "ERROR") throw new Error("Instagram could not process the video");

    await sleep(6000);
  }
  throw new Error("Instagram did not finish processing the video in time");
}
