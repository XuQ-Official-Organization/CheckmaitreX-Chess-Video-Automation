interface Env {
  GITHUB_TOKEN: string;
  GITHUB_OWNER: string;
  GITHUB_REPO: string;
  GITHUB_BRANCH: string;
  WORKFLOW_FILE: string;
  GRACE_MINUTES: string;
  DISPATCH_GUARD: DurableObjectNamespace;
}

interface WorkflowRun {
  event: string;
  path: string;
  head_branch: string;
  created_at: string;
}

interface WorkflowRunsResponse {
  workflow_runs?: WorkflowRun[];
}

interface GuardRecord {
  status: "reserved" | "primary_seen" | "dispatching" | "dispatched";
  nonce: string;
  expiresAt: number;
  updatedAt: string;
}

interface SlotSchedule {
  slot: number;
  hourManila: number;
  minuteManila: number;
}

const SLOTS: SlotSchedule[] = [
  { slot: 0, hourManila: 6, minuteManila: 5 },
  { slot: 1, hourManila: 12, minuteManila: 5 },
  { slot: 2, hourManila: 21, minuteManila: 5 },
  { slot: 3, hourManila: 22, minuteManila: 5 },
];

const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;
const MAX_RECOVERY_AGE_MS = 3 * 60 * 60 * 1000;
const CLAIM_TTL_MS = 2 * 60 * 1000;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function manilaDateParts(now: Date, dayOffset = 0) {
  const local = new Date(now.getTime() + MANILA_OFFSET_MS);
  const date = new Date(
    Date.UTC(
      local.getUTCFullYear(),
      local.getUTCMonth(),
      local.getUTCDate() + dayOffset,
    ),
  );
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth(),
    day: date.getUTCDate(),
  };
}

function scheduledUtcMs(
  date: { year: number; month: number; day: number },
  slot: SlotSchedule,
): number {
  // Manila is UTC+8 and has no daylight-saving changes.
  return Date.UTC(
    date.year,
    date.month,
    date.day,
    slot.hourManila - 8,
    slot.minuteManila,
  );
}

function candidateSchedules(now: Date, graceMinutes: number) {
  const candidates: Array<{
    slot: number;
    targetUtcMs: number;
    scheduleDate: string;
    key: string;
  }> = [];

  const dates = [manilaDateParts(now)];
  // Slot 3 is at 22:05 Manila; allow recovery shortly after midnight.
  if (new Date(now.getTime() + MANILA_OFFSET_MS).getUTCHours() < 3) {
    dates.push(manilaDateParts(now, -1));
  }

  for (const date of dates) {
    const scheduleDate = [
      date.year,
      String(date.month + 1).padStart(2, "0"),
      String(date.day).padStart(2, "0"),
    ].join("-");

    for (const slot of SLOTS) {
      if (date !== dates[0] && slot.slot !== 3) continue;
      const targetUtcMs = scheduledUtcMs(date, slot);
      const elapsedMs = now.getTime() - targetUtcMs;
      if (
        elapsedMs >= graceMinutes * 60 * 1000 &&
        elapsedMs <= MAX_RECOVERY_AGE_MS
      ) {
        candidates.push({
          slot: slot.slot,
          targetUtcMs,
          scheduleDate,
          key: `${scheduleDate}:slot-${slot.slot}`,
        });
      }
    }
  }

  return candidates;
}

async function githubRequest(
  env: Env,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  return fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${env.GITHUB_TOKEN}`,
      "x-github-api-version": "2022-11-28",
      "user-agent": "chess-video-backup-scheduler",
      ...(init.headers ?? {}),
    },
  });
}

async function hasPrimaryScheduledRun(
  env: Env,
  targetUtcMs: number,
  now: Date,
): Promise<boolean> {
  const targetDate = new Date(targetUtcMs).toISOString().slice(0, 10);
  const workflow = encodeURIComponent(env.WORKFLOW_FILE);
  const query = new URLSearchParams({
    event: "schedule",
    branch: env.GITHUB_BRANCH,
    created: targetDate,
    per_page: "100",
  });

  const response = await githubRequest(
    env,
    `/repos/${env.GITHUB_OWNER}/${env.GITHUB_REPO}/actions/workflows/${workflow}/runs?${query.toString()}`,
  );
  if (!response.ok) {
    throw new Error(`GitHub workflow-run lookup failed: HTTP ${response.status}`);
  }

  const body = (await response.json()) as WorkflowRunsResponse;
  const earliestAcceptedMs = targetUtcMs - 3 * 60 * 1000;
  return (body.workflow_runs ?? []).some((run) => {
    const createdMs = Date.parse(run.created_at);
    const workflowPath = run.path.split("@")[0].replace(/^\/+/, "");
    return (
      run.event === "schedule" &&
      workflowPath === `.github/workflows/${env.WORKFLOW_FILE}` &&
      run.head_branch === env.GITHUB_BRANCH &&
      Number.isFinite(createdMs) &&
      createdMs >= earliestAcceptedMs &&
      createdMs <= now.getTime()
    );
  });
}

async function dispatchSlot(env: Env, slot: number): Promise<void> {
  const workflow = encodeURIComponent(env.WORKFLOW_FILE);
  const response = await githubRequest(
    env,
    `/repos/${env.GITHUB_OWNER}/${env.GITHUB_REPO}/actions/workflows/${workflow}/dispatches`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ref: env.GITHUB_BRANCH,
        inputs: { slot: String(slot) },
      }),
    },
  );
  if (response.status !== 204) {
    throw new Error(`GitHub workflow dispatch failed: HTTP ${response.status}`);
  }
}

async function guardRequest(
  env: Env,
  action: "claim" | "primary_seen" | "dispatching" | "dispatched" | "release",
  key: string,
  nonce?: string,
): Promise<{ claimed?: boolean; nonce?: string }> {
  const id = env.DISPATCH_GUARD.idFromName("daily-render-dispatch-guard");
  const stub = env.DISPATCH_GUARD.get(id);
  const response = await stub.fetch("https://guard.internal/state", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, key, nonce }),
  });
  if (!response.ok) throw new Error(`Dispatch guard failed: HTTP ${response.status}`);
  return (await response.json()) as { claimed?: boolean; nonce?: string };
}

async function monitorSchedules(env: Env): Promise<void> {
  if (!env.GITHUB_TOKEN) throw new Error("GITHUB_TOKEN secret is not configured");

  const now = new Date();
  const graceMinutes = Math.max(15, Number(env.GRACE_MINUTES) || 20);
  const candidates = candidateSchedules(now, graceMinutes);

  for (const candidate of candidates) {
    const claim = await guardRequest(env, "claim", candidate.key);
    if (!claim.claimed || !claim.nonce) continue;

    try {
      if (await hasPrimaryScheduledRun(env, candidate.targetUtcMs, now)) {
        await guardRequest(env, "primary_seen", candidate.key, claim.nonce);
        console.log("primary_schedule_seen", candidate.key);
        continue;
      }

      // Re-check immediately before dispatch to reduce the delayed-primary race.
      if (await hasPrimaryScheduledRun(env, candidate.targetUtcMs, new Date())) {
        await guardRequest(env, "primary_seen", candidate.key, claim.nonce);
        console.log("primary_schedule_seen_on_recheck", candidate.key);
        continue;
      }

      // Persist the intent before the network request. If the request times out
      // after GitHub accepted it, we must not blindly dispatch the same slot again.
      await guardRequest(env, "dispatching", candidate.key, claim.nonce);
      await dispatchSlot(env, candidate.slot);
      await guardRequest(env, "dispatched", candidate.key, claim.nonce);
      console.log("backup_dispatched", candidate.key);
    } catch (error) {
      // Only failures before dispatch intent may be retried automatically.
      const guard = await guardRequest(env, "claim", candidate.key).catch(() => ({ claimed: false }));
      if (guard.claimed) {
        await guardRequest(env, "release", candidate.key, guard.nonce).catch(() => undefined);
      }
      console.error(
        "backup_dispatch_check_failed",
        candidate.key,
        error instanceof Error ? error.message : String(error),
      );
    }
  }
}

export class DispatchGuard {
  constructor(
    private readonly state: DurableObjectState,
    private readonly env: Env,
  ) {}

  async fetch(request: Request): Promise<Response> {
    if (request.method !== "POST") return json({ error: "method not allowed" }, 405);

    const body = (await request.json().catch(() => null)) as
      | {
          action?: string;
          key?: string;
          nonce?: string;
        }
      | null;
    if (!body?.key || !body.action) return json({ error: "invalid request" }, 400);

    const now = Date.now();
    const result = await this.state.storage.transaction(async (txn) => {
      const entries = await txn.list<GuardRecord>();
      for (const [entryKey, entry] of entries) {
        if (entry.expiresAt <= now) await txn.delete(entryKey);
      }

      const record = await txn.get<GuardRecord>(body.key!);

      if (body.action === "claim") {
        if (record && record.expiresAt > now) {
          return { claimed: false };
        }
        const nonce = crypto.randomUUID();
        await txn.put<GuardRecord>(body.key!, {
          status: "reserved",
          nonce,
          expiresAt: now + CLAIM_TTL_MS,
          updatedAt: new Date(now).toISOString(),
        });
        return { claimed: true, nonce };
      }

      if (!record || !body.nonce || record.nonce !== body.nonce) {
        return { claimed: false };
      }

      if (body.action === "release") {
        await txn.delete(body.key!);
        return { claimed: true };
      }

      if (
        body.action === "primary_seen" ||
        body.action === "dispatching" ||
        body.action === "dispatched"
      ) {
        await txn.put<GuardRecord>(body.key!, {
          ...record,
          status: body.action,
          // Keep one compact idempotency marker per slot for 45 days.
          expiresAt: now + 45 * 24 * 60 * 60 * 1000,
          updatedAt: new Date(now).toISOString(),
        });
        return { claimed: true };
      }

      return { claimed: false };
    });

    return json(result);
  }
}

export default {
  async fetch(): Promise<Response> {
    return json({ error: "not found" }, 404);
  },

  async scheduled(
    _controller: ScheduledController,
    env: Env,
    context: ExecutionContext,
  ): Promise<void> {
    context.waitUntil(monitorSchedules(env));
  },
} satisfies ExportedHandler<Env>;
