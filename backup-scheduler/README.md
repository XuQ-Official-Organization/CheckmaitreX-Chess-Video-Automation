# Chess Video Backup Scheduler

This is a separate Cloudflare Worker project. It does not replace or modify the existing
`.github/workflows/render.yml` primary schedule or the existing video-generation Worker.

## What it does

- Runs a monitor every five minutes.
- Checks the four Manila schedule windows (06:05, 12:05, 18:05, 00:05).
- Waits at least 45 minutes after the expected GitHub schedule and only recovers within the same Manila date (up to 3.5 hours after the slot).
- Looks for a matching GitHub Actions run with event `schedule` on the configured branch.
- If no primary scheduled run exists, dispatches the existing `render.yml` workflow with the matching slot input.
- Uses one separate SQLite-backed Durable Object per date/slot as a persistent dispatch guard.
- Re-checks GitHub immediately before dispatch and records whether the primary run was seen or the backup was dispatched.

It does not call the Cloudflare video Worker directly, render videos, publish content, change OAuth,
write to the existing D1 database, or access existing Worker secrets.

## Required configuration before deployment

1. Create a fine-grained GitHub token restricted to this repository.
2. Grant only **Actions: Read and write** and repository **Metadata: Read**.
3. Add the token as the Cloudflare Worker secret named `GITHUB_TOKEN`.
4. Deploy this Worker as a separate service named `chess-video-backup-scheduler`.
5. Confirm its Cron Trigger is `*/5 * * * *` and the `DispatchGuard` SQLite Durable Object class is provisioned. Per-slot guard records expire automatically after 45 days.
6. Confirm the first scheduled check in logs before relying on it.

The Worker is intentionally not deployed by this repository change. Production credentials,
Cloudflare resources, and Cron Trigger activation require a separate explicit approval.

## Important reliability boundary

GitHub scheduled events can be delayed. The 45-minute grace period, stale-primary cutoff, shared slot concurrency key, and second run-history
check reduce the chance of racing a late primary event, but no external monitor can prove that
GitHub will never deliver a delayed event after the backup dispatch. The primary workflow also ignores scheduled events older than the 3.5-hour recovery window. Primary and backup dispatches use the same slot-based concurrency key. The existing render Worker
must continue to enforce its per-day/per-slot job and published-video checks.

Before calling GitHub's dispatch endpoint, the monitor persists a `dispatching` marker. If the
network response is ambiguous, it deliberately does not retry that slot automatically; inspect
GitHub Actions first so an accepted dispatch is not repeated.

## Manila schedule mapping

| Manila time | Slot | Content |
| --- | ---: | --- |
| 06:05 | 0 | Opening Feature |
| 12:05 | 1 | Human Decision |
| 18:05 | 2 | Board Turning Point |
| 00:05 | 3 | Cinematic Aftermath |

## Safety

- The primary workflow schedule is updated in the same change so its slots stay aligned with the backup scheduler.
- No changes are made to the existing production Worker, D1 database, R2 bucket, OAuth, or publishing code.
- No manual workflow dispatch is performed by this repository change.
