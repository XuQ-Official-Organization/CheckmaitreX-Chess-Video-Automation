export interface Env {
  AI: Ai;
  DB: D1Database;

  BRAND_NAME: string;
  VIDEO_WIDTH: string;
  VIDEO_HEIGHT: string;
  FPS: string;
  TARGET_DURATION_SEC: string;
  VERTICAL_SHORT_MAX_SEC: string;

  PUBLIC_BASE_URL: string;
  AUTO_APPROVE: string;

  /** Shared secret for /review, /connect and the /api/* endpoints. */
  REVIEW_TOKEN?: string;

  /** Any long passphrase. Encrypts stored OAuth tokens. */
  TOKEN_ENCRYPTION_KEY?: string;

  META_APP_ID?: string;
  META_APP_SECRET?: string;
  TIKTOK_CLIENT_KEY?: string;
  TIKTOK_CLIENT_SECRET?: string;
  X_CLIENT_ID?: string;
  X_CLIENT_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
}

export interface NarrationSegment {
  moveIndex: number;
  text: string;
}

export interface RenderSegment extends NarrationSegment {
  /** MP3 bytes, base64-encoded. No object storage is involved. */
  audioBase64: string;
}

export interface RenderPayload {
  jobId: string;
  title: string;
  subtitle: string;
  brand: string;
  startFen: string | null;
  moves: string[];
  segments: RenderSegment[];
  outputPrefix: string;
  width: number;
  height: number;
  fps: number;
  verticalShortMaxSec: number;
}

export interface RenderResult {
  variants: {
    landscape: string;
    vertical: string;
    verticalShort: string | null;
  };
  /** Local paths on the runner. Used by publish.py, never stored. */
  files?: {
    landscape: string;
    vertical: string;
    verticalShort: string | null;
  };
  durationSec: number;
  sizeBytes: number;
  segmentCount: number;
}
