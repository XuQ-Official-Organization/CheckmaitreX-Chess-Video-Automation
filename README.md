# CheckmaîtreX Chess Video Automation

Automated production pipeline for original, chess-focused storytelling videos under the CheckmaîtreX media brand.

## Supported publishing platforms

| Platform | Status | Behavior |
|---|---|---|
| Facebook Page | Required | Uploads the landscape video directly to the connected Page. |
| YouTube channel | Required | Uploads the landscape video using a resumable upload. |
| TikTok | Paused | Connection, token refresh, and publishing are disabled. |

Instagram, Threads, and X are not part of this project.

## Pipeline

1. **Schedule resolution** — GitHub Actions resolves the due slot using Asia/Manila time and preserves the original schedule date.
2. **Schedule ledger** — Cloudflare D1 records each date+slot and its lifecycle state.
3. **AI story generation** — Workers AI creates the chess story, narration, and move sequence. Chess.js validates every SAN move. Invalid output is retried with targeted feedback; invalid/fallback content is not accepted.
4. **Rendering** — GitHub Actions renders landscape and vertical video variants with narration and animation.
5. **Quality checks** — The Worker rejects incomplete renders and checks dimensions, frame rate, audio, duration, and segment count before approval.
6. **Publishing** — The runner uploads to Facebook and YouTube. Both platforms must confirm publication before the schedule slot is marked published.
7. **Recovery** — A bounded recovery workflow reclaims failed or stale slots, preserves successful platform records, and retries only platforms not already confirmed.

## Manila publishing schedule

| Slot | Manila time | Story angle |
|---:|---:|---|
| 0 | 12:00 PM | Opening Feature |
| 1 | 6:00 PM | Human Decision |
| 2 | 9:00 PM | Board Turning Point |

The schedule runs three times daily at 12:00 PM, 6:00 PM, and 9:00 PM Manila time. It is defined in `.github/workflows/render.yml`; keep the cron expressions, primary resolver, Worker recovery mapping, and backup scheduler synchronized.

## Architecture

- **Cloudflare Worker:** API, AI generation, OAuth callbacks, token encryption/refresh, job lifecycle, and publishing ledger.
- **Cloudflare D1:** videos, render jobs, social accounts, OAuth states, posts, and scheduled slots.
- **Workers AI:** chess-story and narration generation.
- **GitHub Actions:** scheduling, rendering, publishing, CI, and bounded recovery.
- **Renderer:** Python, FFmpeg, Pillow, and chess validation.
- **Video storage:** no R2 dependency. MP4 files are uploaded directly from the Actions runner; review artifacts are retained by GitHub Actions for 3 days. D1 stores video metadata, not the MP4 bytes.

## Required configuration

### Cloudflare Worker secrets

- `REVIEW_TOKEN` — protects private API and review/connect pages.
- `TOKEN_ENCRYPTION_KEY` — encrypts social account credentials.
- `META_APP_ID` and `META_APP_SECRET` — Facebook OAuth.
- `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` — YouTube OAuth.

TikTok credentials are not required while TikTok is paused.

### GitHub Actions secrets and variables

Secrets:
- `WORKER_URL` — deployed Worker origin.
- `API_TOKEN` — must match the Worker `REVIEW_TOKEN`.
- `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` — deployment workflow credentials.

Repository variable:
- `ENABLE_SCHEDULED_PUBLISHING` — keep unset or `false` until the production D1 migration and Worker deployment have been verified. Set it to `true` only after explicit production activation approval. Both the scheduled renderer and recovery dispatcher remain paused until this variable is `true`.

Never commit secret values or paste them into issues, PRs, or logs. Use a high-entropy random `TOKEN_ENCRYPTION_KEY`; changing it later makes existing encrypted social tokens unreadable unless accounts are reconnected.

## Staging environment

`wrangler.jsonc` defines a separate `staging` environment named `chess-video-automation-staging` and binds it to the staging D1 database. It sets `AUTO_APPROVE=false` and uses a separate public Worker URL. It does not inherit production D1.

The staging Worker is not deployed by pull-request CI and has no production OAuth credentials copied into it. After PR merge, the manually triggered `Deploy and verify staging Worker` workflow applies only the additive staging migrations, deploys the staging Worker, and checks its public health endpoint. Running that workflow is a staging write and requires explicit owner approval. Before authenticated staging tests, configure distinct `REVIEW_TOKEN` and `TOKEN_ENCRYPTION_KEY` secrets on the staging Worker; add Facebook/Google OAuth credentials only if an approved staging OAuth test requires them. The read-only `Verify staging Worker smoke tests` workflow also requires staging GitHub environment secrets `STAGING_WORKER_URL` and `STAGING_API_TOKEN`; the API token must match the staging Worker `REVIEW_TOKEN`. Use a separate staging token, never the production token. This smoke test performs GET requests only and does not create jobs, modify D1, connect accounts, or publish content. No staging resources are changed by repository configuration alone.

## Private browser access

Private API calls use the `x-api-token` header (or a Bearer header); API query-string tokens are not accepted. The `/connect?token=...` and `/review?token=...` entry URLs accept the token once, immediately redirect to a clean URL, and establish a one-hour `HttpOnly; Secure; SameSite=Strict` browser session cookie. Links within the private pages no longer carry the token. The OAuth callback continues to validate its one-time state record.

## Database safety

- `schema.sql` contains destructive table drops and is for **local initialization only**.
- `npm run db:init` and `npm run db:init:local` are local-only.
- Remote schema changes must use reviewed additive migrations, for example `npm run db:migrate:remote`.
- Do not run remote migrations or modify production D1 without explicit approval.

## Verification

The CI workflows cover:

- TypeScript type checking and Worker/content tests.
- Chess move legality and narration validation.
- Manila schedule resolution, midnight handling, and manual dispatch.
- Renderer QA and full-duration output variants.
- Publisher syntax and the final Facebook/YouTube/TikTok platform scope.
- Additive migration structure and recovery workflow wiring.

Passing CI does not replace staging verification. Recovery concurrency, real OAuth refresh, Facebook/YouTube uploads, and post-publication reconciliation must be tested in staging before production release.

The manual `Deploy backup scheduler Worker` workflow separately requires the phrase `APPROVE BACKUP SCHEDULER DEPLOYMENT` before updating the existing Cron/Durable Object monitor. It preserves the existing `GITHUB_TOKEN` secret and is not run automatically.

The manual `Deploy Worker` workflow now requires the exact confirmation phrase `APPROVE PRODUCTION RELEASE` and both production migration/deployment checkboxes. It applies the additive production migrations before deploying the Worker, then checks the health endpoint. It does not change secrets or enable `ENABLE_SCHEDULED_PUBLISHING`; scheduled publishing activation remains a separate approval.

## Release gates

1. All required CI checks pass on the final PR head.
2. Review the complete PR diff and additive D1 migration.
3. Obtain explicit approval before staging writes and run staging integration tests.
4. Connect and verify the Facebook Page and YouTube channel through their OAuth flows.
5. Confirm Google/Meta app permissions and publishing limits for the intended schedule.
6. Complete security review and verify recovery/idempotency behavior.
7. Obtain separate explicit approval before merging, applying production migrations, changing production secrets/settings, or deploying.
8. Verify health, scheduled runs, generated videos, platform post IDs/URLs, and recovery behavior after release.

**Production is not considered released until all release gates have evidence.**


The backup scheduler's Cloudflare-side `ENABLE_SCHEDULED_PUBLISHING` variable defaults to `false`. It remains inactive until the owner explicitly enables it, independently of the GitHub Actions schedule gate.
