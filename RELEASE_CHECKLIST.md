# Production Release Checklist

This checklist is the source of truth for release readiness. A task is marked **Verified** only when there is current evidence. A passing CI check does not count as a deployed or live integration test.

## Scope

- Required publishing destinations: Facebook Page and YouTube channel.
- TikTok: intentionally paused until creator settings and per-post consent are implemented.
- Instagram, Threads, and X: not in this project's scope.
- Video files are rendered on GitHub Actions runners; this project does not depend on R2.

## Application implementation

| Area | Item | Status | Evidence / remaining work |
|---|---|---|---|
| User interface | Worker review page | Implemented; live verification pending | `/review` route exists; verify after staging deployment. |
| User interface | Social connection page | Implemented; live verification pending | `/connect` route exists; Facebook OAuth reconnect requires the missing `META_APP_ID` Worker secret. |
| Backend | Worker API and job lifecycle | Implemented in source; production deployment pending | PR #21 merged; active production Worker is still on an older version. |
| Backend | Schedule date preservation | Implemented in source; CI verification pending | Original Manila day and slot are passed through the primary workflow and backup dispatch. |
| Backend | Schedule ledger and bounded recovery | Implemented in source; D1 migration/deployment pending | Additive migration `0003_scheduled_slots.sql`; recovery attempts are bounded. |
| AI | Workers AI story generation | Implemented; production output quality not live-verified | Four attempts, targeted validation feedback, legal SAN validation, no fallback accepted as valid output. |
| Rendering | Landscape and vertical variants | Implemented; final full-duration CI pending | CI checks dimensions, frame rate, audio, duration, and segment count. |
| Publishing | Facebook Page upload | Implemented; live publish test pending | Existing Facebook account row present in production D1. |
| Publishing | YouTube upload | Implemented; live publish test pending | Existing YouTube account row and refresh token present; token refresh not yet verified. |
| Publishing | Duplicate avoidance and post ledger | Implemented in source; production migration pending | Existing post ledger has unique video/platform index; reconciliation requires live test. |
| Backup | Cloudflare backup scheduler | Existing Worker deployed; updated source pending | Cron and Durable Object exist; PR updates date-preserving dispatch logic. |

## Database and Cloudflare

| Item | Status | Evidence / remaining work |
|---|---|---|
| Production D1 core tables | Verified read-only | Existing videos, render jobs, social accounts, OAuth states, and posts tables. |
| Production `scheduled_slots` | Missing | Apply migration `0003_scheduled_slots.sql` after explicit production approval. |
| Production render-job uniqueness | Migration required | Current read-only duplicate audit found no duplicate day/slot pairs; migration `0004_schema_parity.sql` adds the unique index. |
| Production post uniqueness | Verified read-only | Unique `(video_id, platform)` index exists; duplicate audit returned none. |
| Staging D1 core tables | Migration applied | Additive migrations 0003 and 0004 completed successfully in staging run `46641134274`; verify the resulting schema during staging smoke tests. |
| Staging schema parity | Applied; smoke verification pending | Migrations `0003` and `0004` completed successfully in staging run `46641134274`; migration parity tests passed. |
| Staging Worker | Deployed; health verification blocked | Version `5e2373c5-a081-4312-a451-a822c07c930c` deployed to the staging URL with staging D1 and `AUTO_APPROVE=false`; immediate `/health` request returned 404. Workflow now retries for edge propagation. |
| Production Worker | Not updated | Active deployment predates merged PR #21. |
| Backup scheduler Worker | Not updated | Current deployed version predates the source fixes in this PR. |
| Worker secrets | Partially verified by binding names only | Review token, encryption key, Google credentials and Meta app secret bindings exist. `META_APP_ID` is missing. Secret values were not read. |
| Account records | Verified read-only metadata only | Facebook and YouTube rows exist. No token was decrypted or refreshed during this audit. |

## Security and operational checks

- [x] No secret values written to source, logs, or PR descriptions.
- [x] No production database writes or production deployments performed. Staging D1 migrations 0003/0004 were applied by the owner-approved staging workflow.
- [x] No production Worker deployment performed. The owner-approved staging Worker deployment completed.
- [x] No scheduled publishing activation performed.
- [x] Production deployment workflow requires a typed approval phrase and both migration/deployment confirmations.
- [x] Staging deployment workflow is manual and targets staging D1 only.
- [ ] Configure the missing `META_APP_ID` Worker secret before Facebook OAuth reconnection is required.
- [ ] Verify OAuth flows in staging without using production tokens.
- [ ] Verify encrypted token refresh and credential failure handling in staging.
- [ ] Verify the new browser-session/API-token boundary tests in CI and exercise the clean-URL redirect in staging; OAuth callback state still needs staging verification.
- [ ] Confirm GitHub `ENABLE_SCHEDULED_PUBLISHING` remains unset/false until final production activation approval.

## CI and test evidence

- [x] Schedule recovery architecture checks passed on commit `10506f0319ca71ae367fcef7ae65fd8ef9287e17`.
- [x] Full video architecture checks passed on commit `10506f0319ca71ae367fcef7ae65fd8ef9287e17`, including staging Wrangler dry-run.
- [x] Backup scheduler typecheck, date tests, and Wrangler bundle checks passed on commit `10506f0319ca71ae367fcef7ae65fd8ef9287e17`.
- [x] Full-duration storytelling/render pipeline check passed in run `46639755831`, including animated rendering and output verification. Re-run after any subsequent renderer changes.
- [x] PR #22 is merged to `main`; post-merge typecheck, migration parity, scheduler checks, and full-duration renderer verification passed in the recorded runs.
- [x] Staging and gated production deployment workflows are present on `main`.

## Staging release gates

- [x] Owner approved the staging deployment workflow.
- [x] Staging migrations 0003 and 0004 applied successfully in run `46641134274`.
- [x] Staging Worker deployed successfully in run `46641134274`; health check still needs successful verification.
- [ ] Verify `/health` after the propagation-retry workflow passes, then test schedule registration, job creation, generation failure recording, render completion, and recovery claims.
- [ ] Verify review/connect pages and OAuth callback state handling.
- [ ] Test Facebook and YouTube integrations with approved staging test accounts or a safe non-publishing test path.
- [ ] Run the read-only staging smoke workflow to verify health, authenticated GET APIs, query-token rejection, and secure browser-session redirects.
- [ ] Verify OAuth callback state handling with separate staging credentials and approved test accounts.
- [ ] Verify retry/idempotency behavior without publishing duplicate content.
- [ ] Record staging evidence and resolve all failures before production.

## Production release gates

- [x] PR #22 is merged to `main` (merge commit `1e50eb52b1a28fef2d20fac0f723d177a6624fe1`).
- [ ] Owner explicitly approves production D1 migrations and Worker deployment using the gated production workflow.
- [ ] Verify production Worker health and all expected D1 tables/indexes after migration.
- [ ] Configure/verify `META_APP_ID` without exposing its value in chat or source.
- [ ] Verify existing Facebook Page credentials and refresh the YouTube token through the approved flow.
- [ ] Owner separately approves enabling GitHub repository variable `ENABLE_SCHEDULED_PUBLISHING=true`.
- [ ] Run one controlled production schedule and verify both Facebook and YouTube post IDs/URLs.
- [ ] Verify recovery, duplicate prevention, and post-publication ledger reconciliation.
- [ ] Confirm monitoring and failure alerts; retain run links and deployment IDs.
- [ ] Complete post-deployment verification before declaring production released.

## Current release decision

**Not production-ready yet.** PR #22 is merged; full-duration renderer verification passed; staging migrations and Worker deployment completed, but the staging health check returned 404 and needs a retry-verified pass. Remaining blockers include staging OAuth and end-to-end tests, missing production `META_APP_ID`, production YouTube token refresh, production migrations/Worker deployment, backup scheduler deployment, final security/monitoring verification, and separately approved scheduled-publishing activation.
