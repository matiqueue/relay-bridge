import type { QuotaPool, QuotaSnapshot, TokenUsage } from "../providers/types.js";
import type { TaskQuota, TaskRecord } from "./types.js";

/**
 * What a task cost: the tokens of its own runs and the share of its pool's quota it used. Provider-neutral; the
 * provider reports per-step usage and quota snapshots, this module adds them up.
 */

export function addUsage(total: TokenUsage | undefined, step: TokenUsage): TokenUsage {
  return {
    inputTokens: (total?.inputTokens ?? 0) + step.inputTokens,
    outputTokens: (total?.outputTokens ?? 0) + step.outputTokens,
    thinkingTokens: (total?.thinkingTokens ?? 0) + step.thinkingTokens,
    cacheReadTokens: (total?.cacheReadTokens ?? 0) + (step.cacheReadTokens ?? 0),
    totalTokens: (total?.totalTokens ?? 0) + step.totalTokens,
  };
}

export function sameUsage(a: TokenUsage, b: TokenUsage): boolean {
  return (
    a.inputTokens === b.inputTokens &&
    a.outputTokens === b.outputTokens &&
    a.thinkingTokens === b.thinkingTokens &&
    (a.cacheReadTokens ?? 0) === (b.cacheReadTokens ?? 0)
  );
}

const FIELDS = ["inputTokens", "outputTokens", "thinkingTokens", "cacheReadTokens", "totalTokens"] as const;

/**
 * The tokens a task used itself. Records since 0.3 add up the steps of their own runs (`progress.usage`). Earlier
 * records kept the CLI's result, which for a revision that resumed its parent's conversation is the conversation's
 * running total: the parent's total is subtracted then, when it is not larger.
 */
export function ownUsage(record: TaskRecord, parent: TaskRecord | undefined): TokenUsage | undefined {
  const usage = record.outcome?.usage;
  if (!usage || record.progress.usage) return usage;
  const before = parent?.outcome?.usage;
  const sameConversation = record.conversationId !== undefined && parent?.conversationId === record.conversationId;
  if (!before || !sameConversation) return usage;
  if (FIELDS.some((field) => (usage[field] ?? 0) < (before[field] ?? 0))) return usage;
  return {
    inputTokens: usage.inputTokens - before.inputTokens,
    outputTokens: usage.outputTokens - before.outputTokens,
    thinkingTokens: usage.thinkingTokens - before.thinkingTokens,
    cacheReadTokens: (usage.cacheReadTokens ?? 0) - (before.cacheReadTokens ?? 0),
    totalTokens: usage.totalTokens - before.totalTokens,
  };
}

/** The pool an alias draws on in a snapshot. */
export function poolOf(
  snapshot: QuotaSnapshot | undefined,
  task: Pick<TaskRecord, "model" | "orchestrator">,
): QuotaPool | undefined {
  // An Orchestrator run draws on the pool that lists its variant, whatever its planner and executor (Claude included)
  const orchestrator = task.orchestrator?.label;
  if (orchestrator) return snapshot?.pools.find((pool) => pool.models.includes(orchestrator));
  return snapshot?.pools.find((pool) => pool.aliases.includes(task.model.alias));
}

/**
 * The share of a pool's limit window (`weekly` or `5h`) used between the task's start and finish (0.07 = 7 %), and
 * whether it is the task's alone. Undefined when it cannot be told: missing snapshots, disabled window, or reset.
 */
export function windowShareUsed(
  quota: TaskQuota | undefined,
  windowName: string,
): { readonly share: number; readonly alone: boolean } | undefined {
  const start = quota?.atStart.find((w) => w.window === windowName && !w.disabled);
  const finish = quota?.atFinish?.find((w) => w.window === windowName && !w.disabled);
  if (start?.remainingFraction === undefined || finish?.remainingFraction === undefined) return undefined;
  if (start.resetsAt !== undefined && finish.resetsAt !== undefined && start.resetsAt !== finish.resetsAt) {
    // An untouched window has no reset time until the first use; anything else means the window started over
    if (start.remainingFraction < 1) return undefined;
  }
  const share = start.remainingFraction - finish.remainingFraction;
  if (share < 0) return undefined;
  return { share, alone: quota?.overlappingTasks === 0 };
}

export function weeklyShareUsed(
  quota: TaskQuota | undefined,
): { readonly share: number; readonly alone: boolean } | undefined {
  return windowShareUsed(quota, "weekly");
}

export function fiveHourShareUsed(
  quota: TaskQuota | undefined,
): { readonly share: number; readonly alone: boolean } | undefined {
  return windowShareUsed(quota, "5h");
}
