export type PlatformId = "facebook" | "instagram" | "tiktok" | "x" | "youtube";

export interface PlatformMeta {
  id: PlatformId;
  label: string;
  variant: "landscape" | "vertical" | "verticalShort";
  scopes: string[];
  authorizeUrl: string;
  tokenUrl: string;
  clientIdEnv: string;
  clientSecretEnv: string;
  extraAuthParams?: Record<string, string>;
  /** Meta Facebook Login for Business configuration ID. */
  configId?: string;
  pkce?: boolean;
  notes: string;
}

export const PLATFORMS: PlatformMeta[] = [
  {
    id: "facebook",
    label: "Facebook Page",
    variant: "landscape",
    scopes: [
      "pages_show_list",
      "pages_manage_posts",
      "pages_read_engagement",
    ],
    authorizeUrl: "https://www.facebook.com/v27.0/dialog/oauth",
    tokenUrl: "https://graph.facebook.com/v27.0/oauth/access_token",
    clientIdEnv: "META_APP_ID",
    clientSecretEnv: "META_APP_SECRET",
    configId: "1143637301779565",
    notes: "Uses Facebook Login for Business with a system-user access-token configuration. Needs a Page, not a personal profile.",
  },
  {
    id: "instagram",
    label: "Instagram Reels",
    variant: "vertical",
    scopes: [
      "instagram_basic",
      "instagram_content_publish",
      "pages_show_list",
      "pages_read_engagement",
    ],
    authorizeUrl: "https://www.facebook.com/v27.0/dialog/oauth",
    tokenUrl: "https://graph.facebook.com/v27.0/oauth/access_token",
    clientIdEnv: "META_APP_ID",
    clientSecretEnv: "META_APP_SECRET",
    configId: "1143637301779565",
    notes: "Uses Facebook Login for Business and direct resumable video upload; the Business Login configuration must include Instagram publishing permissions.",
  },
  {
    id: "tiktok",
    label: "TikTok",
    variant: "verticalShort",
    scopes: ["video.publish", "user.info.basic"],
    authorizeUrl: "https://www.tiktok.com/v2/auth/authorize/",
    tokenUrl: "https://open.tiktokapis.com/v2/oauth/token/",
    clientIdEnv: "TIKTOK_CLIENT_KEY",
    clientSecretEnv: "TIKTOK_CLIENT_SECRET",
    notes: "Uses FILE_UPLOAD, so no verified domain is needed.",
  },
  {
    id: "x",
    label: "X",
    variant: "landscape",
    scopes: ["tweet.read", "tweet.write", "users.read", "offline.access"],
    authorizeUrl: "https://twitter.com/i/oauth2/authorize",
    tokenUrl: "https://api.twitter.com/2/oauth2/token",
    clientIdEnv: "X_CLIENT_ID",
    clientSecretEnv: "X_CLIENT_SECRET",
    pkce: true,
    notes: "Chunked media upload. Needs a paid X API tier for write access.",
  },
  {
    id: "youtube",
    label: "YouTube",
    variant: "landscape",
    scopes: [
      "https://www.googleapis.com/auth/youtube.upload",
      "https://www.googleapis.com/auth/youtube.readonly",
    ],
    authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    clientIdEnv: "GOOGLE_CLIENT_ID",
    clientSecretEnv: "GOOGLE_CLIENT_SECRET",
    extraAuthParams: { access_type: "offline", prompt: "consent" },
    notes: "Resumable upload. Unverified apps are capped at 2 uploads per day.",
  },
];

export function formatOAuthScopes(platform: PlatformMeta): string {
  return platform.id === "facebook" || platform.id === "instagram" || platform.id === "tiktok"
    ? platform.scopes.join(",")
    : platform.scopes.join(" ");
}

export function findPlatform(id: string): PlatformMeta | undefined {
  return PLATFORMS.find((platform) => platform.id === id);
}
