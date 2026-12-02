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
  REVIEW_TOKEN?: string;
  TOKEN_ENCRYPTION_KEY?: string;
  META_APP_ID?: string;
  META_APP_SECRET?: string;
  TIKTOK_CLIENT_KEY?: string;
  TIKTOK_CLIENT_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
}

export interface StoryCharacter {
  id: string;
  color: string;
  height: number;
}

export interface StageActor {
  id: string;
  x: number;
  pose: "stand" | "sit" | "lean" | "slump" | "cheer";
  arms: "down" | "reach" | "up" | "crossed" | "chin" | "point";
  motion: "still" | "bob" | "sway" | "walk" | "hop" | "tremble";
  face: "left" | "right";
}

export interface NarrationSegment {
  moveIndex: number;
  text: string;
  fen?: string;
  actors?: StageActor[];
  props?: string[];
  environment?: "hall" | "castle" | "street" | "room" | "arena" | "outdoor" | "void";
  camera?: {
    shot: "wide" | "two" | "medium" | "group" | "close";
    focus: number;
  };
}

export interface RenderSegment extends NarrationSegment {
  audioBase64?: string;
}

export interface RenderPayload {
  jobId: string;
  title: string;
  subtitle: string;
  caption: string;
  brand: string;
  startFen: string | null;
  moves: string[];
  cast: StoryCharacter[];
  segments: RenderSegment[];
  outputPrefix?: string;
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
  files?: {
    landscape: string;
    vertical: string;
    verticalShort: string | null;
  };
  durationSec: number;
  sizeBytes: number;
  segmentCount: number;
  quality?: {
    status: string;
    landscape?: { width: number; height: number; fps: number; durationSec: number; audio: boolean };
    vertical?: { width: number; height: number; fps: number; durationSec: number; audio: boolean };
    verticalShort?: { width: number; height: number; fps: number; durationSec: number; audio: boolean } | null;
  };
}
