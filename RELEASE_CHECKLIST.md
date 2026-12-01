# Production Release Checklist

This is the current source of truth for release readiness. Mark an item complete only when current evidence supports it. CI success is not proof of a live production integration.

## Product scope

- Facebook Page and YouTube are the required publishing destinations.
- TikTok remains paused.
- Instagram, Threads, and X are out of scope.
- Video files are rendered on GitHub Actions; no R2 dependency is required.
- The seven-day editorial programme is fixed and must remain unchanged.

## Implementation and CI

| Area | Current status | Evidence / remaining work |
|---|---|---|
| Seven-day editorial programme | Preserved | Monday Chess Chronicles; Tuesday Chess Psychology; Wednesday Chess Legends; Thursday Chess Mysteries; Friday Chess Universe; Saturday Chess Chronicles: Special Edition; Sunday Chess Spotlight. |
| Four Manila schedule slots | Primary schedule merged; Worker/backup alignment in PR #27 | 06:00, 12:00, 18:00, 00:00. PR #27 adds Worker API, recovery, and backup scheduler support. |
| Resolver workflow import | PR #26 open | Fixes the Python import path that caused the last scheduled render workflow to fail before resolving a slot. |
| AI story generation | Implemented in source; live production call not verified | Workers AI generation uses bounded retries, targeted validation feedback, legal SAN validation, and rejects fallback content. |
| Chess move validation | CI verified | Generated SAN line is replayed and validated before a render job is accepted. |
| Video renderer | Full-duration CI verification pending for the current PR heads | Verify landscape and vertical variants, duration, frame rate, dimensions, audio, and segment count. |
| Facebook publishing | Code implemented; live verification pending | Production account row exists; Facebook app ID binding is missing from the deployed Worker. |
| YouTube publishing | Code implemented; live verification blocked | Production account row exists, but stored token expiry is 2026-11-30 and requires reauthentication/refresh. |
| Duplicate prevention | Partially verified | Production posts unique index exists; production render-job date/slot unique index is still missing. |
| Recovery | Code implemented; CI verification in progress/passed by run | Worker and backup scheduler must both support slots 0–3 before deployment. |

## Current PR and CI evidence

- [x] PR #25 merged to `main`; it adds the fourth slot assignment and updates the primary Manila schedule resolver. The seven editorial themes were not changed.
- [ ] PR #26: scheduled render workflow import-path fix. Do not merge until its required checks pass and the owner approves.
- [ ] PR #27: Worker API/recovery and Cloudflare backup scheduler four-slot alignment. Do not merge until its required checks pass and the owner approves.
- [x] On PR #27 head `6bc3569b96447a28414e88e2d3a09d61cad8800a`, Worker/content checks, recovery architecture checks, and backup scheduler typecheck/tests passed.
- [ ] Full-duration renderer verification must finish successfully on the final PR head.
- [ ] Recheck the final PR heads after any additional commits.

## Read-only production audit

No production writes, migrations, secret changes, deployments, or publishing activation were performed during this audit.

| Resource | Verified state | Remaining work |
|---|---|---|
| Production Worker `chess-video-automation` | Exists; deployed version predates the four-slot Worker changes. | Deploy updated source only after explicit production approval and migrations. |
| Worker AI binding | Present. | Verify a real Workers AI generation call after the approved Worker update. |
| Worker secrets/bindings | `REVIEW_TOKEN`, `TOKEN_ENCRYPTION_KEY`, `META_APP_SECRET`, Google OAuth credentials, and other expected bindings are present by name. Secret values were not read. | `META_APP_ID` is missing; add it only through the approved secret-management process. |
| Production D1 core tables | `videos`, `render_jobs`, `social_accounts`, `oauth_states`, and `posts` exist. | Apply reviewed additive migrations after explicit approval. |
| Production D1 schedule ledger | `scheduled_slots` is missing. | Migration `0003_scheduled_slots.sql` is required. |
| Production D1 render-job uniqueness | No duplicate `render_jobs(day, slot)` pairs were found in a read-only audit; the unique index is missing. | Migration `0004_schema_parity.sql` adds `idx_render_jobs_day_slot`. |
| Production D1 video uniqueness | Unique `videos(day, slot)` index exists. | No change required. |
| Production D1 post uniqueness | Unique `posts(video_id, platform)` index exists. | No change required. |
| Facebook account | Account row exists; expiry is not recorded. | Verify OAuth and publishing after `META_APP_ID` is configured. |
| YouTube account | Account row exists; recorded expiry is 2026-11-30. | Reauthenticate or refresh the token through the approved OAuth flow. |
| Backup scheduler Worker | Existing Worker and Durable Object binding are present; deployed version predates current four-slot source. | Deploy updated source only after separate explicit approval. |
| Scheduled publishing | Cloudflare backup scheduler source configuration is `false`; the code fails closed if the gate is absent. | Keep disabled until the owner separately approves activation. |

## Release sequence

1. [ ] Finish PR #26 and PR #27 CI, including full-duration video renderer verification.
2. [ ] Review the final diffs and preserve the original seven-day editorial programme.
3. [ ] Obtain explicit owner approval before merging each PR.
4. [ ] Obtain explicit production approval for D1 migrations `0003` and `0004`.
5. [ ] Deploy the updated production Worker through the gated `Deploy Worker` workflow.
6. [ ] Verify production health, D1 tables/indexes, schedule registration, job creation, generation, rendering, and completion.
7. [ ] Configure the missing Facebook `META_APP_ID` through the approved secret-management process.
8. [ ] Reauthenticate/refresh YouTube and verify Facebook and YouTube publishing with one controlled test.
9. [ ] Obtain separate approval and deploy the updated backup scheduler Worker.
10. [ ] Verify backup recovery, idempotency, and duplicate-post reconciliation.
11. [ ] Complete the security and monitoring review.
12. [ ] Obtain separate approval to enable `ENABLE_SCHEDULED_PUBLISHING=true`.
13. [ ] Verify the first scheduled production cycle and record video IDs, platform post IDs/URLs, workflow runs, and deployment IDs.

## Environment policy

The repository retains legacy staging configuration and workflow files, but **staging is intentionally not used in the current release path**. Do not deploy, migrate, or modify staging resources. Continue with CI checks and read-only production audits until the owner explicitly approves production changes.

## Approval boundaries

The following actions remain blocked until separate explicit approval:

- Merging PRs.
- Applying production D1 migrations.
- Deploying the production Worker.
- Changing production Worker settings or secrets.
- Deploying the production backup scheduler.
- Enabling scheduled automatic publishing.

**Current release decision: NOT PRODUCTION-READY.** The code changes and CI checks are progressing, but the production schema, Worker version, Facebook app ID, YouTube token, backup scheduler deployment, live integration tests, and post-deployment verification remain outstanding.
