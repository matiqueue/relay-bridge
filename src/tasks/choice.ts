import { RelayError } from "../errors.js";
import {
  DEFAULT_EXECUTOR_ALIAS,
  DEFAULT_EXECUTOR_EFFORT,
  NO_EXECUTOR,
  playsRole,
  type Effort,
  type ExecutorAlias,
  type ModelChoice,
  type TaskModelAlias,
} from "../providers/types.js";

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
      `"${model}" only runs as the Orchestrator's planner: standalone Claude models draw on Antigravity's small Claude pool. Give it an executor (hydrogen, neon or sonnet).`,
      { model },
    );
  }
  return { model, effort, executor: chosen, executorEffort: executorEffort ?? DEFAULT_EXECUTOR_EFFORT };
}
