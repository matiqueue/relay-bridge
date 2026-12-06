import { readFile } from "node:fs/promises";
import { fiveHourShareUsed, weeklyShareUsed } from "./cost.js";
import type { TaskStore } from "./store.js";
import { isFinished, type TaskRecord } from "./types.js";

/**
 * What the tools return: compact, snake_case views of a task record. Status views are small enough to poll; the
 * result view carries the report and the verified facts, never the raw event log (unless asked for its tail).
 */
function elapsedSeconds(record: TaskRecord): number | undefined {
  if (!record.startedAt) return undefined;
  const end = record.finishedAt ? Date.parse(record.finishedAt) : Date.now();
  return Math.max(0, Math.round((end - Date.parse(record.startedAt)) / 1000));
}

/** The Orchestrator's roles: `model` is its planner then. Undefined when one model ran alone. */
function orchestratorView(record: TaskRecord) {
  const o = record.orchestrator;
  if (!o) return undefined;
  return {
    variant: o.label,
    planner: record.model.label,
    executor: { alias: o.executor.alias, label: o.executor.label, effort: o.executor.effort },
  };
}

/** Why a queued task has not started: today only an exhausted quota pool. */
function waitingView(record: TaskRecord) {
  const w = record.waiting;
  if (!w || record.status !== "queued") return undefined;
  return { reason: w.reason, pool: w.pool, resets_at: w.resetsAt, since: w.since };
}

export function summaryView(record: TaskRecord) {
  return {
    task_id: record.id,
    status: record.status,
    title: record.title,
    model: record.model.alias,
    effort: record.effort,
    executor: record.orchestrator?.executor.alias,
    waiting_for: waitingView(record),
    execution_mode: record.mode,
    working_directory: record.workingDirectory,
    branch: record.git?.branch,
    revision_of: record.revisionOf,
    created_at: record.createdAt,
    finished_at: record.finishedAt,
  };
}

export function statusView(record: TaskRecord) {
  const p = record.progress;
  return {
    task_id: record.id,
    status: record.status,
    finished: isFinished(record.status),
    title: record.title,
    provider: record.provider,
    model: { alias: record.model.alias, id: record.model.id, label: record.model.label },
    effort: record.effort,
    orchestrator: orchestratorView(record),
    waiting_for: waitingView(record),
    execution_mode: record.mode,
    isolation: record.isolation,
    working_directory: record.workingDirectory,
    workspace: record.workspace,
    branch: record.git?.branch,
    revision_of: record.revisionOf,
    revision_number: record.revisionNumber,
    created_at: record.createdAt,
    started_at: record.startedAt,
    finished_at: record.finishedAt,
    elapsed_seconds: elapsedSeconds(record),
    timeout_minutes: record.timeoutMinutes,
    progress: {
      steps: p.steps,
      tool_calls: p.toolCalls,
      last_activity_at: p.lastActivityAt,
      last_tool: p.lastTool
        ? `${p.lastTool.name}${p.lastTool.summary && p.lastTool.summary !== p.lastTool.name ? `: ${p.lastTool.summary}` : ""}`
        : undefined,
      recent_tools: p.recentTools.map(
        (t) =>
          `${t.name}${t.summary && t.summary !== t.name ? `: ${t.summary}` : ""}${t.error ? ` (error: ${t.error})` : ""}`,
      ),
      last_message: p.lastMessage,
      permission_denials: p.permissionDenials,
    },
    cancel_requested: record.cancelRequested,
    error_code: record.outcome?.errorCode,
    error: record.outcome?.error,
    next: nextStep(record),
  };
}

function nextStep(record: TaskRecord): string {
  switch (record.status) {
    case "queued":
      if (record.waiting) {
        return `Waiting for the ${record.waiting.pool ?? "model"} quota${record.waiting.resetsAt ? ` (expected back ${record.waiting.resetsAt})` : ""}: the task starts or continues its conversation by itself once the pool has quota again. Do other work meanwhile; cancel_agent_task drops it.`;
      }
      return "Waiting for a free slot (RELAY_BRIDGE_MAX_CONCURRENCY). check_agent_status with wait_seconds to wait.";
    case "running":
      return "Still working. Do other work and check back, or call check_agent_status with wait_seconds (up to 300) to wait.";
    case "completed":
      return "Finished. Read get_agent_result, then review the diff and the checks yourself before integrating.";
    case "awaiting_input":
      return "The agent stopped waiting for input. Read get_agent_result and answer with request_task_revision.";
    case "failed":
      if (record.outcome?.errorCode === "QUOTA_EXHAUSTED") {
        return "Quota or rate limit was exhausted. Wait for quota to reset, lower concurrency/effort, or retry with another available model (e.g. hydrogen) via request_task_revision.";
      }
      return "Ended without completing. get_agent_result shows what was done; request_task_revision can continue it.";
    case "timed_out":
    case "cancelled":
      return "Ended without completing. get_agent_result shows what was done; request_task_revision can continue it.";
  }
}

/** Commits are newest first; those before the run's start commit are this run's. */
function commitsSince(commits: readonly { sha: string }[], startSha: string): number {
  const index = commits.findIndex((c) => c.sha === startSha);
  return index === -1 ? commits.length : index;
}

export interface ResultOptions {
  readonly logTail: number;
}

export async function resultView(record: TaskRecord, store: TaskStore, options: ResultOptions) {
  const v = record.verification;
  const git = record.git;
  const view = {
    task_id: record.id,
    status: record.status,
    title: record.title,
    model: { alias: record.model.alias, label: record.model.label },
    effort: record.effort,
    orchestrator: orchestratorView(record),
    execution_mode: record.mode,
    working_directory: record.workingDirectory,
    workspace: record.workspace,
    elapsed_seconds: elapsedSeconds(record),
    conversation_id: record.conversationId,
    revision_of: record.revisionOf,
    report: record.report,
    verified: v
      ? v.kind === "git"
        ? {
            branch: v.branch,
            expected_branch: git?.branch,
            head_sha: v.headSha,
            base_ref: git?.baseRef,
            base_sha: v.baseSha,
            commits: v.commits,
            new_commits_in_this_run: git ? commitsSince(v.commits, git.startSha) : undefined,
            files_changed: v.committedFiles,
            uncommitted_changes: v.uncommitted,
            pushed: v.pushed,
            upstream: v.upstream,
            ahead_of_upstream: v.aheadOfUpstream,
            pull_request: v.pullRequest,
            original_checkout_changes: v.originalCheckoutChanges,
            report_mismatches: v.mismatches,
            review_hint: git
              ? `git -C ${record.workspace} diff ${v.baseSha.slice(0, 12)}...HEAD   # review before integrating`
              : undefined,
          }
        : {
            repository_checked: v.checked,
            changed_paths_during_task: v.changedPaths,
            head_moved: v.headMoved,
            note: v.note,
          }
      : undefined,
    outcome: record.outcome
      ? {
          cli_status: record.outcome.cliStatus,
          finished_reason: record.outcome.finishedReason,
          exit_code: record.outcome.exitCode,
          error_code: record.outcome.errorCode,
          error: record.outcome.error,
          // What this task's own runs used; a resumed conversation's running total is not counted again
          usage: record.outcome.usage,
          quota_used: quotaUsedView(record),
          // The free-text answer only when there is no structured report
          response: record.report ? undefined : record.outcome.response,
        }
      : undefined,
    permission_denials: record.progress.permissionDenials,
    warnings: record.warnings,
    log_tail: options.logTail > 0 ? await logTail(store, record.id, options.logTail) : undefined,
  };
  return view;
}

/** The share of the pool's limits (weekly and 5-hour) the task used, when the provider reported its quota around the runs. */
function quotaUsedView(record: TaskRecord) {
  const weekly = weeklyShareUsed(record.quota);
  const fiveHour = fiveHourShareUsed(record.quota);
  const ref = weekly ?? fiveHour;
  if (!record.quota || !ref) return undefined;
  return {
    pool: record.quota.pool,
    weekly_limit_pct: weekly ? Math.round(weekly.share * 1000) / 10 : undefined,
    five_hour_limit_pct: fiveHour ? Math.round(fiveHour.share * 1000) / 10 : undefined,
    // Other tasks of the pool ran at the same time: their usage is in the share too
    shared_with_tasks: ref.alone ? 0 : (record.quota.overlappingTasks ?? undefined),
  };
}

async function logTail(store: TaskStore, id: string, lines: number): Promise<string[]> {
  const text = await readFile(store.paths(id).events, "utf8").catch(() => "");
  return text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .slice(-lines);
}
