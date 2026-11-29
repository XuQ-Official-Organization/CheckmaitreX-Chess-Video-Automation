import { PLATFORMS, formatOAuthScopes } from "../src/platforms.js";

function assertEqual(actual: string, expected: string, label: string): void {
  if (actual !== expected) {
    throw new Error(`${label}: expected "${expected}", received "${actual}"`);
  }
}

const expectedPlatforms = ["facebook", "tiktok", "youtube"];
assertEqual(
  PLATFORMS.map((platform) => platform.id).join(","),
  expectedPlatforms.join(","),
  "Only Facebook, TikTok, and YouTube may be registered",
);

const facebook = PLATFORMS.find((platform) => platform.id === "facebook");
const tiktok = PLATFORMS.find((platform) => platform.id === "tiktok");
const youtube = PLATFORMS.find((platform) => platform.id === "youtube");

if (!facebook || !tiktok || !youtube) {
  throw new Error("A required final platform is missing.");
}

assertEqual(
  formatOAuthScopes(facebook),
  "pages_show_list,pages_manage_posts,pages_read_engagement",
  "Facebook permissions must remain comma-separated",
);
assertEqual(
  formatOAuthScopes(tiktok),
  "video.publish,user.info.basic",
  "TikTok permissions must remain comma-separated",
);
assertEqual(
  formatOAuthScopes(youtube),
  "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly",
  "YouTube permissions must remain space-separated",
);
