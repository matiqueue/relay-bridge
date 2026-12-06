import { describe, expect, it } from "vitest";
import type { TokenUsage } from "../src/providers/types.js";
import { addUsage, fiveHourShareUsed, ownUsage, poolOf, weeklyShareUsed } from "../src/tasks/cost.js";
import type { TaskQuota, TaskRecord } from "../src/tasks/types.js";

const usage = (input: number, cache = 0): TokenUsage => ({
  inputTokens: input,
  outputTokens: 10,
  thinkingTokens: 5,
  cacheReadTokens: cache,
  totalTokens: input + 10,
});

function task(fields: { usage?: TokenUsage; conversationId?: string; stepUsage?: TokenUsage }): TaskRecord {
  return {
    conversationId: fields.conversationId,
    progress: { usage: fields.stepUsage },
    outcome: fields.usage ? { usage: fields.usage } : undefined,
  } as unknown as TaskRecord;
}

describe("addUsage", () => {
  it("adds the steps of a run, cached input included", () => {
    expect(addUsage(addUsage(undefined, usage(100, 1000)), usage(50, 2000))).toEqual({
      inputTokens: 150,
      outputTokens: 20,
      thinkingTokens: 10,
      cacheReadTokens: 3000,
      totalTokens: 170,
    });
  });
});

describe("ownUsage", () => {
  const parent = task({ usage: usage(1_000_000, 5000), conversationId: "c1" });

  it("subtracts the parent's total from an old revision that reported the conversation's running total", () => {
    const revision = task({ usage: usage(1_230_000, 8000), conversationId: "c1" });
    expect(ownUsage(revision, parent)).toMatchObject({ inputTokens: 230_000, cacheReadTokens: 3000, outputTokens: 0 });
  });

  it("keeps the usage of records that add up their own steps, of other conversations and of smaller totals", () => {
    const counted = task({ usage: usage(1_230_000), conversationId: "c1", stepUsage: usage(1_230_000) });
    expect(ownUsage(counted, parent)?.inputTokens).toBe(1_230_000);
    expect(ownUsage(task({ usage: usage(1_230_000), conversationId: "c2" }), parent)?.inputTokens).toBe(1_230_000);
    expect(ownUsage(task({ usage: usage(400_000), conversationId: "c1" }), parent)?.inputTokens).toBe(400_000);
    expect(ownUsage(task({ usage: usage(400_000), conversationId: "c1" }), undefined)?.inputTokens).toBe(400_000);
  });
});

describe("poolOf", () => {
  const snapshot = {
    takenAt: "2026-12-01T10:00:00.000Z",
    pools: [
      {
        name: "Gemini Models",
        models: ["Gemini 4 Neon", "Orchestrator (Neon)"],
        aliases: ["neon" as const],
        windows: [],
      },
      { name: "Claude and GPT models", models: ["Claude Opus 5.5"], aliases: ["opus" as const], windows: [] },
    ],
  };

  it("charges an Orchestrator run to the pool that lists its variant, even with a Claude planner", () => {
    const opusPlanner = {
      model: { alias: "opus" as const, id: "claude-opus-5-5-high", label: "Claude Opus 5.5 (High)" },
      orchestrator: {
        id: "gemini-pro-orchestrator-neon",
        label: "Orchestrator (Neon)",
        executor: {
          alias: "sonnet" as const,
          id: "claude-sonnet-5-5-medium",
          label: "Claude Sonnet 5.5 (Medium)",
          effort: "medium" as const,
        },
      },
    };
    expect(poolOf(snapshot, opusPlanner)?.name).toBe("Gemini Models");
    expect(poolOf(snapshot, { model: { alias: "neon", id: "x", label: "x" } })?.name).toBe("Gemini Models");
  });
});

describe("weeklyShareUsed", () => {
  const window = (remainingFraction: number, resetsAt: string | undefined) => ({
    window: "weekly",
    remainingFraction,
    resetsAt,
    disabled: false,
  });
  const quota = (
    start: number,
    finish: number,
    overlappingTasks = 0,
    resets: [string | undefined, string | undefined] = [undefined, undefined],
  ): TaskQuota => ({
    pool: "Gemini Models",
    since: "2026-11-29T05:00:00.000Z",
    atStart: [window(start, resets[0])],
    atFinish: [window(finish, resets[1])],
    overlappingTasks,
  });

  it("tells the share of the weekly limit and whether the task ran alone", () => {
    expect(weeklyShareUsed(quota(0.5, 0.42))).toEqual({ share: expect.closeTo(0.08, 6), alone: true });
    expect(weeklyShareUsed(quota(0.5, 0.42, 2))?.alone).toBe(false);
  });

  it("counts from an untouched window, which has no reset time until its first use", () => {
    expect(weeklyShareUsed(quota(1, 0.97, 0, [undefined, "2026-12-06T04:00:00Z"]))?.share).toBeCloseTo(0.03, 6);
  });

  it("cannot tell when the window started over in between or a snapshot is missing", () => {
    expect(weeklyShareUsed(quota(0.1, 0.9, 0, ["2026-12-03T08:00:00Z", "2026-12-10T08:00:00Z"]))).toBeUndefined();
    expect(weeklyShareUsed({ ...quota(0.5, 0.4), atFinish: undefined })).toBeUndefined();
    expect(weeklyShareUsed(undefined)).toBeUndefined();
  });

  it("measures 5-hour quota share and ignores disabled windows", () => {
    const q: TaskQuota = {
      pool: "Gemini Models",
      since: "2026-12-06T10:00:00.000Z",
      atStart: [{ window: "5h", remainingFraction: 0.85, resetsAt: "2026-12-06T15:00:00Z", disabled: false }],
      atFinish: [{ window: "5h", remainingFraction: 0.72, resetsAt: "2026-12-06T15:00:00Z", disabled: false }],
      overlappingTasks: 0,
    };
    expect(fiveHourShareUsed(q)).toEqual({ share: expect.closeTo(0.13, 6), alone: true });
    expect(
      fiveHourShareUsed({
        ...q,
        atStart: [{ window: "5h", remainingFraction: 1, resetsAt: undefined, disabled: true }],
      }),
    ).toBeUndefined();
  });
});
