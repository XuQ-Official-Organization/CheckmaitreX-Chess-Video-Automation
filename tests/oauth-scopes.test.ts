import { PLATFORMS, formatOAuthScopes } from "../src/platforms.js";

function assertEqual(actual: string, expected: string, label: string): void {
  if (actual !== expected) {
    throw new Error(`${label}: expected "${expected}", received "${actual}"`);
  }
}

const facebook = PLATFORMS.find((platform) => platform.id === "facebook");
const instagram = PLATFORMS.find((platform) => platform.id === "instagram");
const tiktok = PLATFORMS.find((platform) => platform.id === "tiktok");
const x = PLATFORMS.find((platform) => platform.id === "x");
const youtube = PLATFORMS.find((platform) => platform.id === "youtube");

if (!facebook || !instagram || !tiktok || !x || !youtube) {
  throw new Error("Expected all configured platforms to exist.");
}

assertEqual(facebook.configId ?? "", "1143637301779565", "Facebook must use the approved Login for Business configuration");
assertEqual(formatOAuthScopes(facebook), "pages_show_list,pages_manage_posts,pages_read_engagement", "Facebook legacy scope metadata must remain unchanged");
assertEqual(instagram.configId ?? "", "1143637301779565", "Instagram must use the configured Facebook Login for Business flow");
assertEqual(formatOAuthScopes(instagram), "instagram_basic,instagram_content_publish,pages_show_list,pages_read_engagement", "Instagram permissions must be comma-separated");
assertEqual(formatOAuthScopes(tiktok), "video.publish,user.info.basic", "TikTok permissions must remain comma-separated");
assertEqual(formatOAuthScopes(x), "tweet.read tweet.write users.read offline.access", "X permissions must remain space-separated");
assertEqual(formatOAuthScopes(youtube), "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly", "YouTube permissions must remain space-separated");
