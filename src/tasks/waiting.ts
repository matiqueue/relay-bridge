import type { AgentProvider, QuotaPool, QuotaSnapshot } from "../providers/types.js";
import { poolOf } from "./cost.js";
import type { TaskRecord, TaskWaiting } from "./types.js";

/**
 * Whether a queued task should wait for quota, and how. A task waits while its pool has a window at zero; it is not
 * looked at again before `checkAfter`. A fresh reading of the pool decides; the reset time the provider gave is only
 * shown, because quota can come back sooner (the user switches accounts, buys credits). Without a reading, a task that
 * was told to wait keeps waiting until `checkAfter`, then starts and finds out.
 */
export function quotaHold(
  task: Pick<TaskRecord, "model" | "orchestrator" | "waiting">,
  snapshot: QuotaSnapshot | undefined,
  now: number,
  recheckMs: number,
): TaskWaiting | undefined {
  const waiting = task.waiting;
  if (waiting && now < Date.parse(waiting.checkAfter)) return waiting;
  const pool = poolOf(snapshot, task);
  if (!pool || !isExhausted(pool)) return undefined;
  return {
    reason: "quota",
    pool: pool.name,
    resetsAt: refillTime(pool, now),
    since: waiting?.since ?? new Date(now).toISOString(),
    checkAfter: new Date(now + recheckMs).toISOString(),
  };
}

/** A window that applies right now and is used up. */
export function isExhausted(pool: QuotaPool): boolean {
  return pool.windows.some((w) => !w.disabled && w.remainingFraction !== undefined && w.remainingFraction <= 0);
}

/** When every exhausted window has reset again, if the provider said and it lies ahead. */
function refillTime(pool: QuotaPool, now: number): string | undefined {
  const resets = pool.windows
    .filter((w) => !w.disabled && w.remainingFraction !== undefined && w.remainingFraction <= 0)
    .map((w) => (w.resetsAt ? Date.parse(w.resetsAt) : Number.NaN));
  if (resets.length === 0 || resets.some((t) => !Number.isFinite(t))) return undefined;
  const latest = Math.max(...resets);
  return latest > now ? new Date(latest).toISOString() : undefined;
}

/** Quota readings shared by every task of a provider: one `agy -p /usage` call serves all checks within `maxAgeMs`. */
export class QuotaReadings {
  private readonly readings = new Map<string, { readonly at: number; readonly snapshot: QuotaSnapshot | undefined }>();

  async read(provider: AgentProvider, maxAgeMs: number): Promise<QuotaSnapshot | undefined> {
    const cached = this.readings.get(provider.id);
    if (cached && Date.now() - cached.at < maxAgeMs) return cached.snapshot;
    const snapshot = await provider.readQuota();
    this.readings.set(provider.id, { at: Date.now(), snapshot });
    return snapshot;
  }
}
