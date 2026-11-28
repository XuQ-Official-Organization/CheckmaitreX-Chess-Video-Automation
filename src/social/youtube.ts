import type { PublishContext, PublishResult } from "./types";
import { caption } from "./types";

const UPLOAD = "https://www.googleapis.com/upload/youtube/v3/videos";

export async function publish(ctx: PublishContext): Promise<PublishResult> {
  const key = ctx.video.variants.landscape;
  const object = await ctx.env.VIDEOS.get(key);
  if (!object) throw new Error("landscape variant is missing from R2");

  const size = object.size;

  const start = await fetch(`${UPLOAD}?uploadType=resumable&part=snippet,status`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${ctx.accessToken}`,
      "content-type": "application/json; charset=UTF-8",
      "x-upload-content-type": "video/mp4",
      "x-upload-content-length": String(size),
    },
    body: JSON.stringify({
      snippet: {
        title: ctx.video.title.slice(0, 100),
        description: caption(ctx).slice(0, 4900),
        categoryId: "22",
      },
      status: {
        privacyStatus: "public",
        selfDeclaredMadeForKids: false,
      },
    }),
  });

  if (!start.ok) throw new Error(`YouTube upload init returned ${start.status}`);

  const location = start.headers.get("location");
  if (!location) throw new Error("YouTube did not return an upload URL");

  const put = await fetch(location, {
    method: "PUT",
    headers: {
      "content-type": "video/mp4",
      "content-length": String(size),
    },
    body: object.body,
  });

  const data = (await put.json()) as { id?: string; error?: { message?: string } };
  if (!put.ok || !data.id) {
    throw new Error(data.error?.message ?? `YouTube upload returned ${put.status}`);
  }

  return { id: data.id, url: `https://youtu.be/${data.id}` };
}
