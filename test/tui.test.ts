import { describe, expect, it } from "vitest";
import { parseCommand } from "../src/cli/relay-bridge-command.js";
import { computeStats, formatStatsTable } from "../src/tasks/stats.js";
import { emptyProgress, type TaskRecord } from "../src/tasks/types.js";
import { stripAnsi, useColor, visibleWidth } from "../src/tui/ansi.js";
import { Canvas } from "../src/tui/canvas.js";
import { flowModel, renderFlow } from "../src/tui/flow.js";
import { renderMenu, renderStats } from "../src/tui/views.js";

const NOW = Date.parse("2026-12-01T12:00:00.000Z");

function task(overrides: Partial<TaskRecord> & { id: string; title: string }): TaskRecord {
  const progress = emptyProgress();
  progress.steps = 42;
  progress.toolCalls = 17;
  progress.usage = {
    inputTokens: 120_000,
    outputTokens: 9_000,
    thinkingTokens: 0,
    cacheReadTokens: 300_000,
    totalTokens: 129_000,
  };
  progress.lastTool = { name: "run_command", summary: "npm test", at: new Date(NOW).toISOString() };
  return {
    schemaVersion: 1,
    provider: "antigravity",
    model: { alias: "neon", id: "gemini-4-neon-high", label: "Gemini 4 Neon (High)" },
    effort: "high",
    orchestrator: {
      id: "gemini-pro-orchestrator-neon",
      label: "Orchestrator (Neon)",
      executor: { alias: "hydrogen", id: "gemini-4-hydrogen-high", label: "Gemini 4 Hydrogen (High)", effort: "high" },
    },
    task: "Synthetic task body.",
    mode: "modify",
    isolation: "worktree",
    workingDirectory: "/work/shop",
    workspace: "/work/shop-wt",
    referenceDirectories: [],
    git: undefined,
    timeoutMinutes: 60,
    createdAt: new Date(NOW - 300_000).toISOString(),
    revisionOf: undefined,
    revisionNumber: 0,
    revisionInstructions: undefined,
    resumeConversationId: undefined,
    snapshotBefore: undefined,
    status: "running",
    updatedAt: new Date(NOW).toISOString(),
    startedAt: new Date(NOW - 252_000).toISOString(),
    finishedAt: undefined,
    ownerPid: undefined,
    process: undefined,
    conversationId: undefined,
    cancelRequested: undefined,
    progress,
    outcome: undefined,
    report: undefined,
    verification: undefined,
    warnings: [],
    ...overrides,
  };
}

const RECORDS: TaskRecord[] = [
  task({ id: "rb-20261201-run001", title: "Add CSV export to orders" }),
  task({
    id: "rb-20261201-wait01",
    title: "Plan the billing module",
    status: "queued",
    startedAt: undefined,
    model: { alias: "opus", id: "claude-opus-5-5-high", label: "Claude Opus 5.5 (High)" },
    orchestrator: {
      id: "gemini-pro-orchestrator-neon",
      label: "Orchestrator (Neon)",
      executor: {
        alias: "sonnet",
        id: "claude-sonnet-5-5-medium",
        label: "Claude Sonnet 5.5 (Medium)",
        effort: "medium",
      },
    },
    waiting: {
      reason: "quota",
      pool: "Gemini Models",
      resetsAt: undefined,
      since: new Date(NOW).toISOString(),
      checkAfter: new Date(NOW + 60_000).toISOString(),
    },
  }),
  task({
    id: "rb-20261201-done01",
    title: "Bump dependencies",
    status: "completed",
    model: { alias: "hydrogen", id: "gemini-4-hydrogen-low", label: "Gemini 4 Hydrogen (Low)" },
    effort: "low",
    orchestrator: undefined,
    finishedAt: new Date(NOW - 60_000).toISOString(),
  }),
  task({
    id: "rb-20261120-old001",
    title: "Long finished",
    status: "completed",
    finishedAt: "2026-11-20T10:00:00.000Z",
  }),
];

const MODEL = flowModel(RECORDS, {
  now: NOW,
  version: "0.3.0",
  lead: "Claude Opus 5.5",
  quota: {
    takenAt: new Date(NOW).toISOString(),
    pools: [
      {
        name: "Gemini Models",
        models: [],
        aliases: [],
        windows: [{ window: "weekly", remainingFraction: 0.42, resetsAt: undefined, disabled: false }],
      },
    ],
  },
});

describe("Canvas", () => {
  it("draws boxes and text, clips at the width and cuts long text with an ellipsis", () => {
    const canvas = new Canvas(12);
    canvas.box(0, 0, 12, 3, { fg: 75 }, { text: "hi" });
    canvas.text(1, 1, "a long piece of text", undefined, 10);
    canvas.text(10, 2, "overflow");
    const plain = canvas.lines(false);
    expect(plain[0]).toBe("╭─ hi ─────╮");
    expect(plain[1]).toBe("│a long pi…│");
    expect(plain.every((line) => visibleWidth(line) <= 12)).toBe(true);
    const colored = canvas.lines(true);
    expect(colored[0]).toContain("\u001b[38;5;75m");
    expect(stripAnsi(colored[0]!)).toBe(plain[0]);
  });
});

describe("flowModel", () => {
  it("shows running, waiting and recently finished agents with their roles, leaving old ones out", () => {
    expect(MODEL.agents.map((a) => a.id)).toEqual(["rb-20261201-run001", "rb-20261201-wait01", "rb-20261201-done01"]);
    const [running, waiting, done] = MODEL.agents;
    expect(running).toMatchObject({
      lead: { name: "Neon", effort: "high", vendor: "Gemini" },
      executor: { name: "Hydrogen", effort: "high" },
      activity: "run_command npm test",
      elapsedSeconds: 252,
    });
    expect(waiting).toMatchObject({ waitingFor: "Gemini Models", lead: { name: "Opus", vendor: "Claude" } });
    expect(done?.executor).toBeUndefined();
    expect(MODEL.counts).toMatchObject({ running: 1, waiting: 1, queued: 0 });
    expect(MODEL.pools).toEqual([{ name: "Gemini Models", weeklyPct: 42, exhausted: false }]);
  });
});

describe("renderFlow", () => {
  it.each([40, 60, 100, 160])("fits %i columns and shows the lead, the bridge and every agent", (width) => {
    const lines = renderFlow(MODEL, width, 5).lines(true);
    expect(lines.every((line) => visibleWidth(line) <= width)).toBe(true);
    const text = lines.map(stripAnsi).join("\n");
    expect(text).toContain("Claude Opus 5.5");
    expect(text).toContain("Relay Bridge 0.3.0");
    expect(text).toContain("◇ Neon high");
    expect(text).toContain("◆ Hydrogen high");
    expect(text).toContain("waiting for quota");
    expect(text).toContain("● Hydrogen low · alone");
  });

  it("animates what is running and stays still when nothing is", () => {
    const a = renderFlow(MODEL, 120, 1).lines(false).join("\n");
    const b = renderFlow(MODEL, 120, 2).lines(false).join("\n");
    expect(a).not.toBe(b);
    const idle = flowModel([], { now: NOW, version: "0.3.0", lead: "Claude Code", quota: undefined });
    expect(renderFlow(idle, 120, 1).lines(false)).toEqual(renderFlow(idle, 120, 2).lines(false));
    expect(renderFlow(idle, 120, 1).lines(false).join("\n")).toContain("No agents at work");
  });
});

describe("menu and statistics", () => {
  it("renders the menu within the width", () => {
    const lines = renderMenu(1, 80, "0.3.0", 0).lines(true);
    expect(lines.every((line) => visibleWidth(line) <= 80)).toBe(true);
    const text = lines.map(stripAnsi).join("\n");
    expect(text).toContain("Live flow");
    expect(text).toContain("▶ 2  Statistics");
  });

  it("renders the statistics with tabs and windows, clipped and scrolled", () => {
    const table = formatStatsTable(computeStats(RECORDS, { now: new Date(NOW) }), "0.3.0", "summary").split("\n");
    const lines = renderStats(table, "summary", { kind: "all", label: "all time" }, 50, 12, 0, true);
    expect(lines.every((line) => visibleWidth(line) <= Math.max(50, visibleWidth(lines[0]!)))).toBe(true);
    expect(stripAnsi(lines[0]!)).toContain(" summary ");
    expect(stripAnsi(lines[1]!)).toContain("[a] all time");
    expect(lines.slice(3).every((line) => visibleWidth(line) <= 50)).toBe(true);
    expect(lines.length).toBeLessThanOrEqual(12);
  });
});

describe("the relay-bridge command", () => {
  it("opens the UI without arguments and passes stats options through", () => {
    expect(parseCommand([])).toEqual({ kind: "ui", start: "menu" });
    expect(parseCommand(["flow"])).toEqual({ kind: "ui", start: "flow" });
    expect(parseCommand(["flow", "--once"])).toEqual({ kind: "flow-once" });
    expect(parseCommand(["stats", "models", "7d", "--json"])).toEqual({
      kind: "stats",
      args: ["models", "7d", "--json"],
    });
    expect(parseCommand(["--help"])).toEqual({ kind: "help" });
    expect(parseCommand(["nope"])).toMatchObject({ kind: "error" });
  });

  it("colors only a terminal, never with NO_COLOR, always with FORCE_COLOR", () => {
    expect(useColor({ isTTY: true }, {})).toBe(true);
    expect(useColor({ isTTY: false }, {})).toBe(false);
    expect(useColor({ isTTY: true }, { NO_COLOR: "1" })).toBe(false);
    expect(useColor({ isTTY: false }, { FORCE_COLOR: "1" })).toBe(true);
  });
});
