export type PlatformId = "facebook" | "tiktok" | "x" | "youtube";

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
    notes: "Uses Facebook Login for Business and stores the selected Page token. Meta may revoke tokens; a missing expiry does not guarantee permanent validity.",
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
    notes: "Direct publishing is paused until creator settings and explicit per-post consent are implemented. Token renewal works while the provider refresh token remains valid.",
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
    notes: "Publishing stays disabled by default until X API usage and budget are explicitly approved.",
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
    notes: "Google Testing-mode authorizations expire after 7 days; production OAuth policy review is still required for durable publishing.",
  },
];

export function formatOAuthScopes(platform: PlatformMeta): string {
  return platform.id === "facebook" || platform.id === "tiktok"
    ? platform.scopes.join(",")
    : platform.scopes.join(" ");
}

export function findPlatform(id: string): PlatformMeta | undefined {
  return PLATFORMS.find((platform) => platform.id === id);
}
