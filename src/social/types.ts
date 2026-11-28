import type { Env } from "../types";

export interface VideoForPost {
  id: string;
  title: string;
  subtitle: string;
  durationSec: number;
  variants: { landscape: string; vertical: string; verticalShort: string | null };
}

export interface PublishContext {
  env: Env;
  accessToken: string;
  externalId: string | null;
  extra: Record<string, unknown>;
  video: VideoForPost;
  /** Absolute URL of the variant this platform receives. */
  mediaUrl: string;
  fileName: string;
}

export interface PublishResult {
  id: string;
  url?: string;
}

export function caption(ctx: PublishContext): string {
  return `${ctx.video.title}\n\n${ctx.video.subtitle}\n\n#chess #chessvideo #AIgenerated`;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
