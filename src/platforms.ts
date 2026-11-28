export type PlatformId = "facebook" | "instagram" | "threads" | "tiktok" | "x" | "youtube";

export interface PlatformMeta {
  id: PlatformId;
  label: string;
  /** Which rendered variant this platform receives. */
  variant: "landscape" | "vertical" | "verticalShort";
  scopes: string[];
  authorizeUrl: string;
  tokenUrl: string;
  /** Env var names holding the client credentials. */
  clientIdEnv: string;
  clientSecretEnv: string;
  extraAuthParams?: Record<string, string>;
  /** True when the platform requires PKCE. */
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
      "pages_read_engagement",
      "pages_manage_posts",
      "business_management",
    ],
    authorizeUrl: "https://www.facebook.com/v21.0/dialog/oauth",
    tokenUrl: "https://graph.facebook.com/v21.0/oauth/access_token",
    clientIdEnv: "META_APP_ID",
    clientSecretEnv: "META_APP_SECRET",
    notes: "Needs a Facebook Page you administer, plus App Review for pages_manage_posts.",
  },
  {
    id: "instagram",
    label: "Instagram Reels",
    variant: "verticalShort",
    scopes: ["instagram_basic", "instagram_content_publish", "pages_show_list"],
    authorizeUrl: "https://www.facebook.com/v21.0/dialog/oauth",
    tokenUrl: "https://graph.facebook.com/v21.0/oauth/access_token",
    clientIdEnv: "META_APP_ID",
    clientSecretEnv: "META_APP_SECRET",
    notes: "Needs an IG Business or Creator account linked to a Page. Reels cap at 3 minutes.",
  },
  {
    id: "threads",
    label: "Threads",
    variant: "vertical",
    scopes: ["threads_basic", "threads_content_publish"],
    authorizeUrl: "https://threads.net/oauth/authorize",
    tokenUrl: "https://graph.threads.net/oauth/access_token",
    clientIdEnv: "THREADS_APP_ID",
    clientSecretEnv: "THREADS_APP_SECRET",
    notes: "Separate Threads app in the Meta developer console.",
  },
  {
    id: "tiktok",
    label: "TikTok",
    variant: "vertical",
    scopes: ["video.publish", "video.upload", "user.info.basic"],
    authorizeUrl: "https://www.tiktok.com/v2/auth/authorize/",
    tokenUrl: "https://open.tiktokapis.com/v2/oauth/token/",
    clientIdEnv: "TIKTOK_CLIENT_KEY",
    clientSecretEnv: "TIKTOK_CLIENT_SECRET",
    notes: "An unaudited app can only post privately. Submit for audit to post publicly.",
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
    notes: "Posting requires a paid API tier.",
  },
  {
    id: "youtube",
    label: "YouTube",
    variant: "landscape",
    scopes: ["https://www.googleapis.com/auth/youtube.upload"],
    authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    clientIdEnv: "GOOGLE_CLIENT_ID",
    clientSecretEnv: "GOOGLE_CLIENT_SECRET",
    extraAuthParams: { access_type: "offline", prompt: "consent" },
    notes: "An unaudited Google Cloud project can only upload privately.",
  },
];

export function findPlatform(id: string): PlatformMeta | undefined {
  return PLATFORMS.find((p) => p.id === id);
}
