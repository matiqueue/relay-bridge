import { RelayError } from "../errors.js";
import {
  DEFAULT_EXECUTOR_ALIAS,
  DEFAULT_EXECUTOR_EFFORT,
  isExecutorAlias,
  NO_EXECUTOR,
  playsRole,
  type Effort,
  type ExecutorAlias,
  type ModelChoice,
  type ResolvedRun,
  type TaskModelAlias,
} from "../providers/types.js";
import type { TaskOrchestrator, TaskRecord } from "./types.js";

/** An executor as a task names it: an executor alias, `"none"` for a single model, or nothing for the default. */
export type ExecutorRequest = ExecutorAlias | typeof NO_EXECUTOR | undefined;

/**
 * What a task runs, from what it asked for. A planner without an executor gets the default one (the Orchestrator is
 * the default); `"none"` runs the model alone. Roles a model cannot play are refused here, before any provider call.
 */
export function chooseModels(
  model: TaskModelAlias,
  effort: Effort,
  executor: ExecutorRequest,
  executorEffort: Effort | undefined,
): ModelChoice {
  const chosen: ExecutorAlias | undefined =
    executor === NO_EXECUTOR
      ? undefined
      : (executor ?? (playsRole(model, "planner") ? DEFAULT_EXECUTOR_ALIAS : undefined));
  if (chosen && !playsRole(model, "planner")) {
    throw new RelayError(
      "INVALID_INPUT",
      `"${model}" cannot plan for an executor. Choose neon, carbon or opus as the model, or executor "none" to run ${model} alone.`,
      { model, executor: chosen },
    );
  }
  if (!chosen && !playsRole(model, "single")) {
    throw new RelayError(
      "INVALID_INPUT",
      `"${model}" only runs as the Orchestrator's planner: standalone Claude models draw on Antigravity's small Claude pool. Give it an executor (helium, hydrogen, neon or sonnet).`,
      { model },
    );
  }
  return { model, effort, executor: chosen, executorEffort: executorEffort ?? DEFAULT_EXECUTOR_EFFORT };
}

/** A revision keeps its parent's executor, or its parent's single model. */
export function parentExecutor(parent: TaskRecord): ExecutorRequest {
  const alias = parent.orchestrator?.executor.alias;
  return alias && isExecutorAlias(alias) ? alias : NO_EXECUTOR;
}

/** The roles a record runs, as the provider takes them. */
export function runOf(record: TaskRecord): ResolvedRun {
  const model = {
    alias: record.model.alias,
    modelId: record.model.id,
    label: record.model.label,
    effort: record.effort,
  };
  const o = record.orchestrator;
  if (!o) return { model, executor: undefined, orchestrator: undefined };
  return {
    model,
    executor: { alias: o.executor.alias, modelId: o.executor.id, label: o.executor.label, effort: o.executor.effort },
    orchestrator: { modelId: o.id, label: o.label },
  };
}

export function taskOrchestrator(run: ResolvedRun): TaskOrchestrator | undefined {
  if (!run.executor || !run.orchestrator) return undefined;
  const { executor, orchestrator } = run;
  return {
    id: orchestrator.modelId,
    label: orchestrator.label,
    executor: { alias: executor.alias, id: executor.modelId, label: executor.label, effort: executor.effort },
  };
}
