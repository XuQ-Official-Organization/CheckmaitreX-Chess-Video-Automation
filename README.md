# CheckmaîtreX Chess Video Automation

Automated pipeline for original chess-story videos under the CheckmaîtreX media brand.

## Publishing scope

| Platform | Status |
|---|---|
| Facebook Page | Required publishing destination |
| YouTube channel | Required publishing destination |
| TikTok | Paused |
| Instagram, Threads, X | Out of scope |

## Pipeline

1. Resolve one of four daily schedule slots using Asia/Manila time and preserve its original calendar date.
2. Record the date/slot lifecycle in Cloudflare D1.
3. Generate an original chess story, narration, storyboard, and legal SAN move sequence with Workers AI and chess.js validation.
4. Render landscape and vertical video variants with narration and animation on GitHub Actions.
5. Verify video dimensions, frame rate, audio, duration, segment count, and required variants.
6. Record the completed video and publish to Facebook and YouTube only when the publishing gate is explicitly enabled.
7. Reconcile failures and retry only when duplicate-post checks permit it.

Invalid AI output is retried with targeted validation feedback. Fallback content is not accepted as a valid generated video.

## Manila schedule

| Slot | Manila time | Editorial assignment |
|---:|---:|---|
| 0 | 6:00 AM | Opening Feature |
| 1 | 12:00 PM | Human Decision |
| 2 | 6:00 PM | Board Turning Point |
| 3 | 12:00 AM | Midnight Feature |

The four GitHub cron expressions are in `.github/workflows/render.yml`. The primary resolver, Worker API/recovery logic, D1 constraints, and Cloudflare backup scheduler must all use the same slot mapping.

The fixed seven-day editorial programme remains unchanged:

1. Monday — Chess Chronicles
2. Tuesday — Chess Psychology
3. Wednesday — Chess Legends
4. Thursday — Chess Mysteries
5. Friday — Chess Universe
6. Saturday — Chess Chronicles: Special Edition
7. Sunday — Chess Spotlight

Each slot changes the story assignment within that day's editorial theme; it does not replace the seven-day programme.

## Architecture

- **Cloudflare Worker:** API, Workers AI generation, OAuth callbacks, encrypted token refresh, job lifecycle, review, and publishing ledger.
- **Cloudflare D1:** video metadata, render jobs, social accounts, OAuth states, posts, and schedule ledger.
- **GitHub Actions:** schedule resolution, video rendering, publishing, CI, and bounded recovery.
- **Renderer:** Python, FFmpeg, Pillow, and chess validation.
- **Video storage:** no R2 dependency. MP4 files are generated on the Actions runner and uploaded directly to supported platforms; D1 stores metadata rather than MP4 bytes.

## Required configuration

### Cloudflare Worker secrets

- `REVIEW_TOKEN` — protects private APIs and review/connect pages.
- `TOKEN_ENCRYPTION_KEY` — encrypts stored social credentials.
- `META_APP_ID` and `META_APP_SECRET` — Facebook OAuth.
- `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` — YouTube OAuth.

TikTok credentials are not required while TikTok is paused.

### GitHub Actions secrets and variables

Secrets:
- `WORKER_URL` — production Worker origin.
- `API_TOKEN` — must match the Worker `REVIEW_TOKEN`.
- `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` — gated deployment workflow.

Repository variable:
- `ENABLE_SCHEDULED_PUBLISHING` — keep unset or `false` until production schema, Worker, integrations, and security checks are verified. Set to `true` only after separate explicit activation approval.

Never commit secret values or paste them into issues, PRs, or logs. Changing `TOKEN_ENCRYPTION_KEY` without reconnecting accounts can make existing encrypted credentials unreadable.

## Environment policy

The repository retains an older staging configuration and staging workflow files for reference. **Staging is not part of the current release path and must not be deployed or modified.** All remaining implementation and validation work is done in GitHub CI and read-only production audits until the owner explicitly approves production changes.

## Database safety

- `schema.sql` contains destructive table drops and is for local initialization only.
- Do not run `npm run db:init` against a remote database.
- Production schema changes must use reviewed additive migrations `0003_scheduled_slots.sql` and `0004_schema_parity.sql`.
- Do not run remote migrations or modify production D1 without explicit approval.

## Verification

CI covers TypeScript type checking, AI-content validation, legal chess moves, four-slot schedule resolution, backup recovery, publishing scope, migration structure, renderer QA, and full-duration output variants.

CI does not prove that the live Workers AI call succeeds, that real OAuth tokens refresh, or that Facebook and YouTube accept uploads. Those require controlled production verification after explicit approval.

## Production release gates

1. All required CI checks pass on the final PR heads.
2. Review and merge the implementation PRs only with owner approval.
3. Confirm production D1 has the schedule ledger and render-job uniqueness constraint.
4. Confirm required Worker bindings and secrets without exposing their values; add the missing Facebook `META_APP_ID` through the approved secret-management process.
5. Reconnect or refresh the expired YouTube credential through the approved OAuth flow.
6. Obtain explicit approval for production D1 migrations and Worker deployment using the gated workflow.
7. Separately approve the backup scheduler deployment.
8. Perform one controlled end-to-end generation and publishing test, verify platform post IDs/URLs, and confirm recovery and duplicate prevention.
9. Separately approve enabling `ENABLE_SCHEDULED_PUBLISHING=true`.

**Production is not released until every gate has current evidence and post-deployment verification passes.**
