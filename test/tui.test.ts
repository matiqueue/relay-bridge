import { describe, expect, it } from "vitest";
import { parseCommand } from "../src/cli/relay-bridge-command.js";
import { computeStats, formatStatsTable } from "../src/tasks/stats.js";
import { emptyProgress, type TaskRecord } from "../src/tasks/types.js";
import { PALETTE, stripAnsi, useColor, visibleWidth } from "../src/tui/ansi.js";
import { Canvas } from "../src/tui/canvas.js";
import { flowModel, phaseOf, renderFlow, type FlowModel } from "../src/tui/flow.js";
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
        windows: [
          { window: "weekly", remainingFraction: 0.42, resetsAt: "2026-12-03T12:00:00.000Z", disabled: false },
          { window: "5h", remainingFraction: 0.7, resetsAt: "2026-12-01T16:49:00.000Z", disabled: false },
        ],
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
      phase: "working",
      lead: { name: "Neon", effort: "high" },
      executor: { name: "Hydrogen", effort: "high" },
      activity: "run_command npm test",
      activityFresh: true,
      elapsedSeconds: 252,
    });
    expect(waiting).toMatchObject({ phase: "waiting", waitingFor: "Gemini Models", lead: { name: "Opus" } });
    expect(done).toMatchObject({ phase: "done", executor: undefined });
    expect(MODEL.counts).toMatchObject({ running: 1, waiting: 1, queued: 0 });
    expect(MODEL.pools).toEqual([
      {
        name: "Gemini Models",
        fiveHourPct: 70,
        fiveHourResetsAt: "2026-12-01T16:49:00.000Z",
        fiveHourDisabled: false,
        weeklyPct: 42,
        weeklyResetsAt: "2026-12-03T12:00:00.000Z",
        exhausted: false,
      },
    ]);
  });
});

describe("phaseOf", () => {
  const at = (ms: number) => new Date(NOW - ms).toISOString();
  it.each([
    ["handover", { status: "running", startedAt: at(3_000) }],
    ["working", { status: "running", startedAt: at(60_000) }],
    ["returning", { status: "completed", finishedAt: at(5_000) }],
    ["returning", { status: "failed", finishedAt: at(5_000) }],
    ["done", { status: "completed", finishedAt: at(60_000) }],
    ["failed", { status: "timed_out", finishedAt: at(60_000) }],
    ["queued", { status: "queued", startedAt: undefined }],
    ["input", { status: "awaiting_input" }],
    ["stopped", { status: "cancelled", finishedAt: at(5_000) }],
  ] as const)("%s for %o", (phase, overrides) => {
    expect(phaseOf(task({ id: "rb-x", title: "x", ...overrides }), NOW)).toBe(phase);
  });

  it("puts live agents first, so the first row shows the traffic", () => {
    const model = flowModel(
      [
        task({ id: "rb-old", title: "Old", status: "completed", finishedAt: new Date(NOW - 60_000).toISOString() }),
        task({ id: "rb-back", title: "Back", status: "completed", finishedAt: new Date(NOW - 5_000).toISOString() }),
      ],
      { now: NOW, version: "0.3.0", lead: "Claude Opus 5.5", quota: undefined },
    );
    expect(model.agents.map((a) => a.phase)).toEqual(["returning", "done"]);
  });
});

describe("renderFlow", () => {
  const text = (model: FlowModel, width: number, frame: number, height?: number) =>
    renderFlow(model, width, frame, height).lines(false);
  const single = (overrides: Partial<TaskRecord>) =>
    flowModel([task({ id: "rb-one", title: "One", ...overrides })], {
      now: NOW,
      version: "0.3.0",
      lead: "Claude Opus 5.5",
      quota: undefined,
    });

  it("centers the lead above the bridge, with an arrow down to it", () => {
    const lines = text(MODEL, 100, 0);
    const leadLine = lines.findIndex((line) => line.includes("Claude Opus 5.5"));
    const leadAt = lines[leadLine]!.indexOf("Claude Opus 5.5") + "Claude Opus 5.5".length / 2;
    expect(Math.abs(leadAt - 50)).toBeLessThanOrEqual(2);
    const arrow = lines.findIndex((line) => line[50] === "▼");
    expect(arrow).toBeGreaterThan(leadLine);
    expect(lines[arrow + 1]).toContain("─");
    expect(lines.findIndex((line) => line.includes("Relay Bridge 0.3.0"))).toBe(arrow + 2);
  });

  it("sends a task down while it is handed over and a result up while it returns", () => {
    const down = single({ startedAt: new Date(NOW - 2_000).toISOString() });
    const up = single({ status: "completed", finishedAt: new Date(NOW - 2_000).toISOString() });
    const below = (model: FlowModel, frame: number) => text(model, 80, frame).slice(4).join("\n");
    const frames = (model: FlowModel) => [0, 1, 2, 3, 4, 5, 6].map((f) => below(model, f));
    // The legend and the roles use the same marks; a packet is one that is followed by neither
    const taskPacket = /●(?! task going out)/;
    const resultPacket = /◆(?! result coming back| Hydrogen)/;
    expect(frames(down).every((frame) => frame.includes("task received"))).toBe(true);
    expect(frames(down).some((frame) => taskPacket.test(frame))).toBe(true);
    expect(frames(down).some((frame) => resultPacket.test(frame))).toBe(false);
    expect(frames(up).every((frame) => frame.includes("result on its way"))).toBe(true);
    expect(frames(up).some((frame) => resultPacket.test(frame))).toBe(true);
    expect(frames(up).some((frame) => taskPacket.test(frame))).toBe(false);
    expect(new Set(frames(down)).size).toBeGreaterThan(1);
    expect(new Set(frames(up)).size).toBeGreaterThan(1);
  });

  it("keeps finished and waiting agents still, with a dotted line to a waiting one", () => {
    const done = single({ status: "completed", finishedAt: new Date(NOW - 60_000).toISOString() });
    expect(text(done, 80, 1)).toEqual(text(done, 80, 2));
    const waiting = single({
      status: "queued",
      startedAt: undefined,
      waiting: RECORDS[1]!.waiting,
    });
    expect(text(waiting, 80, 1)).toEqual(text(waiting, 80, 2));
    expect(text(waiting, 80, 0).join("\n")).toContain("┆");
  });

  it("fits the height and counts the agents it leaves out", () => {
    const many = flowModel(
      Array.from({ length: 8 }, (_, i) => task({ id: `rb-${i}`, title: `Task ${i}` })),
      { now: NOW, version: "0.3.0", lead: "Claude Opus 5.5", quota: undefined },
    );
    const lines = text(many, 80, 0, 30);
    expect(lines.length).toBeLessThanOrEqual(30);
    expect(lines.join("\n")).toContain("+6 more");
  });

  it.each([40, 60, 100, 160])("fits %i columns and shows the lead, the bridge and every agent", (width) => {
    const lines = renderFlow(MODEL, width, 5).lines(true);
    expect(lines.every((line) => visibleWidth(line) <= width)).toBe(true);
    const text = lines.map(stripAnsi).join("\n");
    expect(text).toContain("Claude Opus 5.5");
    expect(text).toContain("Relay Bridge 0.3.0");
    expect(text).toContain("5h");
    expect(text).toContain("7d");
    expect(text).toContain("◇ Neon high");
    expect(text).toContain("◆ Hydrogen high");
    expect(text).toContain("waiting for quota");
    expect(text).toContain("● Hydrogen low · alone");
  });

  it("shows both 5-hour and 7-day quota limits (and multiple pools) in the bridge box", () => {
    const multiPool = flowModel([], {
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
            windows: [
              { window: "5h", remainingFraction: 0.7, resetsAt: "2026-12-01T16:49:00.000Z", disabled: false },
              { window: "weekly", remainingFraction: 0.92, resetsAt: "2026-12-07T12:00:00.000Z", disabled: false },
            ],
          },
          {
            name: "Claude and GPT models",
            models: [],
            aliases: [],
            windows: [
              { window: "5h", remainingFraction: 1, resetsAt: undefined, disabled: true },
              { window: "weekly", remainingFraction: 1, resetsAt: undefined, disabled: false },
            ],
          },
        ],
      },
    });
    const rendered = renderFlow(multiPool, 100, 0).lines(false).join("\n");
    expect(rendered).toContain("5h");
    expect(rendered).toContain("70% (4h49m)");
    expect(rendered).toContain("7d");
    expect(rendered).toContain("92% (6d0h)");
    expect(rendered).toContain("Claude/GPT");
    expect(rendered).toContain("5h off");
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
  it.each([44, 80, 100])("renders the menu within %i columns", (width) => {
    const lines = renderMenu(1, width, "0.3.0", 0, {
      running: 2,
      queued: 1,
      totalTasks: 20,
      fiveHourPct: 70,
      weeklyPct: 92,
    }).lines(true);
    expect(lines.every((line) => visibleWidth(line) <= width)).toBe(true);
    const text = lines.map(stripAnsi).join("\n");
    expect(text).toContain("Live flow");
    expect(text).toContain("▶ 2  Statistics");
    expect(text).toContain("2 running");
    expect(text).toContain("5h 70%");
    expect(text).toContain("7d 92%");
  });

  it("renders the menu cleanly without live summary data", () => {
    const lines = renderMenu(0, 90, "0.3.0", 0).lines(false);
    expect(lines.every((line) => visibleWidth(line) <= 90)).toBe(true);
    const text = lines.join("\n");
    expect(text).toContain("▶ 1  Live flow");
    expect(text).toContain("  2  Statistics");
  });

  it("colors the statistics with one accent and greys", () => {
    const table = formatStatsTable(computeStats(RECORDS, { now: new Date(NOW) }), "0.3.0", "summary").split("\n");
    const lines = renderStats(table, "summary", { kind: "all", label: "all time" }, 120, 40, 0, true);
    const used = new Set([...lines.join("").matchAll(/38;5;(\d+)/g)].map((m) => Number(m[1])));
    const allowed = new Set<number>([PALETTE.bridge, PALETTE.text, PALETTE.muted, PALETTE.faint, PALETTE.quiet]);
    expect([...used].filter((c) => !allowed.has(c))).toEqual([]);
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
