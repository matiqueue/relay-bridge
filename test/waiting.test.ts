import { describe, expect, it } from "vitest";
import type { QuotaSnapshot } from "../src/providers/types.js";
import type { TaskRecord } from "../src/tasks/types.js";
import { isExhausted, quotaHold } from "../src/tasks/waiting.js";

const NOW = Date.parse("2026-12-01T10:00:00.000Z");
const task = (waiting?: TaskRecord["waiting"]) =>
  ({
    model: { alias: "neon", id: "gemini-4-neon-medium", label: "Gemini 4 Neon (Medium)" },
    orchestrator: {
      id: "gemini-pro-orchestrator-neon",
      label: "Orchestrator (Neon)",
      executor: { alias: "hydrogen", id: "gemini-4-hydrogen-high", label: "Gemini 4 Hydrogen (High)", effort: "high" },
    },
    waiting,
  }) as Pick<TaskRecord, "model" | "orchestrator" | "waiting">;

function snapshot(weekly: number, fiveHour = 1, fiveHourDisabled = weekly <= 0): QuotaSnapshot {
  return {
    takenAt: new Date(NOW).toISOString(),
    pools: [
      {
        name: "Gemini Models",
        models: ["Gemini 4 Neon", "Orchestrator (Neon)"],
        aliases: ["neon"],
        windows: [
          { window: "weekly", remainingFraction: weekly, resetsAt: "2026-12-03T08:04:12Z", disabled: false },
          { window: "5h", remainingFraction: fiveHour, resetsAt: "2026-12-01T12:00:00Z", disabled: fiveHourDisabled },
        ],
      },
    ],
  };
}

describe("quotaHold", () => {
  it("holds a task whose pool has a window at zero, with the expected refill and the next check", () => {
    expect(quotaHold(task(), snapshot(0), NOW, 60_000)).toEqual({
      reason: "quota",
      pool: "Gemini Models",
      resetsAt: "2026-12-03T08:04:12.000Z",
      since: "2026-12-01T10:00:00.000Z",
      checkAfter: "2026-12-01T10:01:00.000Z",
    });
    expect(quotaHold(task(), snapshot(0.4, 0), NOW, 60_000)?.resetsAt).toBe("2026-12-01T12:00:00.000Z");
  });

  it("lets a task start when its pool has quota, a disabled window does not count", () => {
    expect(quotaHold(task(), snapshot(0.4), NOW, 60_000)).toBeUndefined();
    expect(isExhausted(snapshot(0.4, 0, true).pools[0]!)).toBe(false);
  });

  it("does not look again before checkAfter, then trusts a fresh reading over the expected refill", () => {
    const held = quotaHold(task(), snapshot(0), NOW, 60_000);
    expect(quotaHold(task(held), snapshot(1), NOW + 30_000, 60_000)).toBe(held);
    // The account switched or credits arrived: quota is back long before the announced reset
    expect(quotaHold(task(held), snapshot(1), NOW + 61_000, 60_000)).toBeUndefined();
    expect(quotaHold(task(held), snapshot(0), NOW + 61_000, 60_000)?.since).toBe(held?.since);
  });

  it("starts when quota cannot be read once the wait it was told is over", () => {
    expect(quotaHold(task(), undefined, NOW, 60_000)).toBeUndefined();
  });
});
