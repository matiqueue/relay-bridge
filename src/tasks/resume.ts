import type { ProviderEvent } from "../providers/types.js";
import type { TaskRecord } from "./types.js";

/**
 * Why Relay Bridge resumes a run's own conversation instead of finishing the task:
 * - "denied": the turn ended at a command headless mode had to deny;
 * - "unfinished": the agent stopped short of its final answer (e.g. after waiting for a background command);
 * - "quota": the model quota ran out; the task waits for the pool to refill, then carries on.
 */
export type ResumeReason = "denied" | "unfinished" | "quota";

/** How often a task may be resumed for "denied" or "unfinished"; running out of quota is not the agent's doing. */
export const MAX_CONTINUATIONS = 2;

export function countsAsContinuation(reason: ResumeReason): boolean {
  return reason !== "quota";
}

/** What the CLI prints when headless mode had to deny an approval and ended the turn (agy 1.5.15). */
const AUTO_DENIED = /auto-denied|cannot prompt|no output produced/i;

/** Why a run that "succeeded" has no report, if it has none. */
export function missingReport(
  record: Pick<TaskRecord, "progress" | "denialsSeen">,
  result: Extract<ProviderEvent, { kind: "result" }> | undefined,
  hasReport: boolean,
  stderr: string,
): "denied" | "unfinished" | undefined {
  if (!result || result.status !== "SUCCESS" || hasReport) return undefined;
  const newDenials = record.progress.permissionDenials.length > (record.denialsSeen ?? 0);
  return AUTO_DENIED.test(stderr) || newDenials ? "denied" : "unfinished";
}

/** What the resumed conversation is told. Every prompt starts the same way, so it reads as Relay Bridge's. */
export function resumePrompt(reason: ResumeReason, denials: readonly string[]): string {
  switch (reason) {
    case "denied":
      return [
        "Relay Bridge: your last turn ended because a command needed an approval that cannot be given in this run, so it was denied" +
          (denials.length > 0 ? `: ${denials.join("; ")}.` : "."),
        "Do not run it again in that form and do not look for a workaround of the policy. Commands that leave the sandbox must be plain commands without $(...), backticks or heredocs: write long text (such as a pull request description) to a temporary file and pass the file (gh pr create --body-file <file>).",
        "Continue the task and finish with the JSON report the output schema requires. Mention a command you could not run under known_issues, or as the blocker if the task cannot be done without it.",
      ].join(" ");
    case "unfinished":
      return "Relay Bridge: your last turn ended without the final JSON report. If any work is left, finish it now (including any background command you were waiting for); then answer with the JSON report the output schema requires.";
    case "quota":
      return "Relay Bridge: your last turn ended because the model quota ran out; it has refilled. Check where the work stands (git status, git log), continue the task from there without redoing finished steps, and finish with the JSON report the output schema requires.";
  }
}

/** The warning the task keeps about the resumption. */
export function resumeWarning(
  reason: ResumeReason,
  denials: readonly string[],
  number: number,
  resetsAt: string | undefined,
): string {
  switch (reason) {
    case "denied":
      return `The agent's turn ended at a command that needed approval${denials.length > 0 ? ` (${denials.join("; ")})` : ""}; Relay Bridge resumed the conversation and told it to continue without it (continuation ${number} of ${MAX_CONTINUATIONS}).`;
    case "unfinished":
      return `The agent's turn ended without its report; Relay Bridge resumed the conversation and asked it to finish and report (continuation ${number} of ${MAX_CONTINUATIONS}).`;
    case "quota":
      return `The model quota ran out during the run; the task waits for its pool to refill${resetsAt ? ` (expected ${resetsAt})` : ""} and then continues the same conversation.`;
  }
}

const RESET_PHRASE = /(?:resets|refresh(?:es)?)\s+in\s+([^\n.;]+)/i;
const RESET_UNIT = /(\d+)\s*(days?|day|d|hours?|hrs?|hr|h|minutes?|mins?|min|m|seconds?|secs?|sec|s)(?=\d|\s|,|$)/gi;

/** "Resets in 4h32m9s" or "refresh in 4 hours, 49 minutes" in a quota message, as an ISO timestamp. */
export function resetFromMessage(message: string, now: number): string | undefined {
  const phrase = RESET_PHRASE.exec(message)?.[1];
  if (!phrase) return undefined;
  let seconds = 0;
  let matched = false;
  for (const [, raw, unit] of phrase.matchAll(RESET_UNIT)) {
    const value = Number(raw);
    const kind = (unit ?? "").toLowerCase()[0];
    if (kind === "d") seconds += value * 86_400;
    else if (kind === "h") seconds += value * 3600;
    else if (kind === "m") seconds += value * 60;
    else if (kind === "s") seconds += value;
    matched = true;
  }
  return matched ? new Date(now + seconds * 1000).toISOString() : undefined;
}
