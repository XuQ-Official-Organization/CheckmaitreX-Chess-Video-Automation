# CheckmaîtreX — Chess Video Only

**Brand:** Daily Chess Lab  
**Editorial identity:** Chess Stories. Human Minds. Extraordinary Games.

This repository contains the isolated video-generation pipeline. It creates chess stories, validates the chess line, renders narrated video variants, and records video metadata. It does **not** publish to social platforms and does not include OAuth or social-account workflows.

## Current release boundaries

- Active implementation branch: `integration/video-only-pipeline`
- Production legacy Worker: `chess-video-automation` — do not overwrite it with this project.
- New video-only Worker name: `checkmaitrex-video-only`
- `wrangler.jsonc` deliberately contains a database-ID release gate. It must not be deployed until a dedicated video-only production D1 database has been approved and provisioned.
- `wrangler.staging.jsonc` targets the isolated staging database and Worker only.
- No production deployment, database migration, secret change, or merge is performed by the verification workflow.

The existing `chess-video-db` belongs to the legacy production application and contains social-publishing tables and records. Although its video tables have compatible columns, it is **not** the target for this isolated video-only Worker. Reusing it could collide with existing daily video slots and legacy workflows.

## What the pipeline does

1. Chooses one of seven fixed editorial themes based on the Manila calendar day.
2. Requests structured story content from Cloudflare Workers AI.
3. Retries invalid model output up to four times; it fails closed rather than substituting a hardcoded story.
4. Replays the SAN chess line with `chess.js` and rejects illegal positions.
5. Validates narration, scene descriptions, cast, and board positions.
6. Stores a render job in D1.
7. Uses GitHub Actions and FFmpeg/Pillow to render landscape and vertical MP4 variants with local Piper narration.
8. Checks duration, dimensions, frame rate, audio, narration levels, and caption fit.
9. Records the QA result and video metadata only after the render passes validation.

## Editorial programme

| Manila weekday | Editorial desk |
|---|---|
| Monday | Chess Chronicles |
| Tuesday | Chess Psychology |
| Wednesday | Chess Legends |
| Thursday | Chess Mysteries |
| Friday | Chess Universe |
| Saturday | Chess Chronicles: Special Edition |
| Sunday | Chess Spotlight |

The workflow defines three daily slots: **12:00 PM, 6:00 PM, and 9:00 PM Manila time**. GitHub scheduled workflows run only from the repository's default branch; the schedule is not activated by this feature branch.

## Output and quality rules

- Landscape: 1920 × 1080 at 30 FPS.
- Vertical: 1080 × 1920 at 30 FPS.
- Target duration: 1–5 minutes.
- Narration: 8–40 complete segments.
- Chess line: 4–40 legal SAN plies.
- Vertical short: generated only when the full video exceeds the configured short-duration threshold.
- QA must pass before a video is marked complete.
- Captions are fitted without silently truncating narration.
- Voice-model licensing is checked against the model card before synthesis.

## Worker API

Public:
- `GET /` — service information.
- `GET /health` — health check.

Protected by `VIDEO_API_TOKEN` using the `x-api-token` header or a Bearer token:
- `POST /api/jobs?slot=0|1|2` — create or resume a render job.
- `GET /api/jobs/:id` — read job status.
- `POST /api/jobs/:id/complete` — record a QA-passed render.
- `POST /api/jobs/:id/fail` — record a failed render.
- `GET /jobs` — list recent render jobs.
- `GET /videos` — list recent video metadata.

The API does not accept the legacy `REVIEW_TOKEN` as a substitute for `VIDEO_API_TOKEN`. Missing or invalid API credentials are rejected.

## Required GitHub Actions secrets

The video-render workflow expects these repository secrets:

| Secret | Purpose |
|---|---|
| `VIDEO_WORKER_URL` | Base URL of the dedicated video-only Worker |
| `VIDEO_API_TOKEN` | Must match the `VIDEO_API_TOKEN` secret bound to that Worker |

The Cloudflare API token is needed only by the separate staging deployment workflow. Never place secret values in source files, workflow logs, issues, or commits.

## Database

`schema.sql` creates only the `videos` and `render_jobs` tables and their indexes. It contains no social-publishing tables and no destructive `DROP` statements.

The package script `db:init:local` initializes only a local D1 database. There is intentionally no package script for remote database initialization.

Before production release:
1. Approve and provision a dedicated video-only production D1 database.
2. Set its database ID in the production Worker configuration.
3. Confirm the schema against that dedicated database.
4. Bind the dedicated database as `DB`.
5. Bind `VIDEO_API_TOKEN` to the new Worker.
6. Set the two GitHub Actions secrets above.
7. Run the production-readiness checks and review their results.
8. Obtain explicit approval before deployment.

Do not point this Worker at `chess-video-db`, and do not replace the legacy `chess-video-automation` Worker.

## Verification

The `Verify storytelling pipeline` workflow runs:
- TypeScript typecheck.
- Structured AI-content and legal-chess-line tests.
- Worker API authentication and request-boundary tests.
- Python renderer unit tests.
- A full-duration synthetic render.
- Output dimension, frame-rate, duration, and audio checks.

The `Render self-test` workflow independently exercises local narration and video rendering.

The isolated staging deployment workflow is manual-only. It must not be run unless staging deployment is explicitly approved.

## Release checklist

- [x] Video-only Worker routes and API authentication implemented in the feature branch.
- [x] No social publishing, OAuth, or account-management routes in the video-only Worker.
- [x] AI content validation and legal chess-line replay implemented.
- [x] Renderer and narration quality checks implemented.
- [x] Automated typecheck, content, API-security, and renderer tests pass in the latest recorded verification run.
- [x] Full-duration synthetic render passes in the latest recorded verification run.
- [ ] Dedicated production D1 database provisioned and approved.
- [ ] Production Worker configuration bound to that dedicated database.
- [ ] GitHub Actions production URL and API-token secret names verified.
- [ ] Isolated end-to-end API/render test completed with approved credentials.
- [ ] Security and release review completed.
- [ ] Production deployment explicitly approved and performed.
- [ ] Post-deployment health and authentication checks passed.

A checked item means the corresponding implementation or test has been verified. It does not imply that production has been deployed.
