import type { PublishContext, PublishResult } from "./types";
import { caption, sleep } from "./types";

const THREADS = "https://graph.threads.net/v1.0";

export async function publish(ctx: PublishContext): Promise<PublishResult> {
  const userId = ctx.externalId;
  if (!userId) throw new Error("no Threads user id stored; reconnect");

  const create = await fetch(`${THREADS}/${userId}/threads`, {
    method: "POST",
    body: new URLSearchParams({
      media_type: "VIDEO",
      video_url: ctx.mediaUrl,
      text: caption(ctx),
      access_token: ctx.accessToken,
    }),
  });

  const created = (await create.json()) as { id?: string; error?: { message?: string } };
  if (!create.ok || !created.id) {
    throw new Error(created.error?.message ?? `Threads returned ${create.status}`);
  }

  await waitForContainer(ctx.accessToken, created.id);

  const publishRes = await fetch(`${THREADS}/${userId}/threads_publish`, {
    method: "POST",
    body: new URLSearchParams({
      creation_id: created.id,
      access_token: ctx.accessToken,
    }),
  });

  const published = (await publishRes.json()) as { id?: string; error?: { message?: string } };
  if (!publishRes.ok || !published.id) {
    throw new Error(published.error?.message ?? `Threads publish returned ${publishRes.status}`);
  }

  return { id: published.id, url: "https://www.threads.net/" };
}

async function waitForContainer(token: string, containerId: string): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const res = await fetch(
      `${THREADS}/${containerId}?fields=status,error_message&access_token=${encodeURIComponent(token)}`,
    );
    const data = (await res.json()) as { status?: string; error_message?: string };

    if (data.status === "FINISHED") return;
    if (data.status === "ERROR") {
      throw new Error(data.error_message ?? "Threads could not process the video");
    }

    await sleep(6000);
  }
  throw new Error("Threads did not finish processing the video in time");
}
