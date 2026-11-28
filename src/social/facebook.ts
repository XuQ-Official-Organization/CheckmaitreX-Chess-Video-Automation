import type { PublishContext, PublishResult } from "./types";
import { caption } from "./types";

const GRAPH = "https://graph.facebook.com/v21.0";

export async function publish(ctx: PublishContext): Promise<PublishResult> {
  const pageId = ctx.externalId ?? (ctx.extra.pageId as string | undefined);
  if (!pageId) throw new Error("no Facebook Page id stored; reconnect the account");

  const body = new URLSearchParams({
    file_url: ctx.mediaUrl,
    description: caption(ctx),
    access_token: ctx.accessToken,
  });

  const res = await fetch(`${GRAPH}/${pageId}/videos`, { method: "POST", body });
  const data = (await res.json()) as { id?: string; error?: { message?: string } };

  if (!res.ok || !data.id) {
    throw new Error(data.error?.message ?? `Facebook returned ${res.status}`);
  }

  return { id: data.id, url: `https://www.facebook.com/${data.id}` };
}
