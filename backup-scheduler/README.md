# Chess Video Backup Scheduler

This is a separate Cloudflare Worker that monitors the primary GitHub Actions schedule. It does not replace the video-generation Worker or the primary `.github/workflows/render.yml` workflow.

## Schedule and recovery behavior

- Runs a monitor every five minutes.
- Monitors the four Manila schedule slots: 06:00, 12:00, 18:00, and 00:00.
- Waits for the configured grace period (45 minutes in the current Worker configuration).
- Recovers a missed slot only while it remains inside the 3.5-hour recovery window.
- Preserves the original Manila calendar date, including the midnight slot whose UTC timestamp falls on the previous date.
- Checks GitHub Actions history for a matching scheduled run before dispatching the primary `render.yml` workflow.
- Uses a SQLite-backed Durable Object per date/slot as a persistent dispatch guard.
- Records dispatch intent before calling GitHub so an ambiguous network result is not blindly retried.

| Manila time | Slot | Editorial assignment |
|---|---:|---|
| 06:00 | 0 | Opening Feature |
| 12:00 | 1 | Human Decision |
| 18:00 | 2 | Board Turning Point |
| 00:00 | 3 | Midnight Feature |

## Operational boundaries

The backup scheduler does not render videos, publish content, change OAuth credentials, or write to the video Worker D1 database. It only dispatches the existing GitHub Actions workflow when the separate scheduled-publishing gate is enabled.

The current source configuration keeps `ENABLE_SCHEDULED_PUBLISHING=false`. The gate must remain disabled until the owner separately approves production activation.

## Deployment requirements

1. Use a fine-grained GitHub token restricted to this repository.
2. Grant only Actions read/write and repository metadata read permissions.
3. Store it as the Cloudflare Worker secret `GITHUB_TOKEN`.
4. Verify the existing Cron Trigger (`*/5 * * * *`) and `DispatchGuard` SQLite Durable Object binding.
5. Run typecheck, schedule tests, and Wrangler dry-run before requesting production deployment approval.

The Worker is already present in the production Cloudflare account, but the deployed version predates the current four-slot source. Updating it requires the separate approval phrase in the repository's `Deploy backup scheduler Worker` workflow.

## Reliability boundary

The grace period and GitHub run-history checks reduce races with delayed primary schedules but cannot guarantee that GitHub will never deliver a late event after a backup dispatch. The primary Worker must continue enforcing per-day/per-slot job uniqueness and published-video checks.

If a GitHub dispatch request has an ambiguous result after the intent marker is saved, the scheduler deliberately stops automatic retries for that slot. Inspect GitHub Actions before manually recovering it.
