import path from "node:path";
import type { QuotaSnapshot, TokenUsage } from "../providers/types.js";
import { fiveHourShareUsed, weeklyShareUsed } from "../tasks/cost.js";
import { formatDuration, formatTokens } from "../tasks/stats.js";
import type { TaskRecord, TaskStatus } from "../tasks/types.js";
import { PALETTE, SCANNER, type Style } from "./ansi.js";
import { Canvas } from "./canvas.js";

/** One model in a role: "Neon high". */
export interface FlowRole {
  readonly name: string;
  readonly effort: string;
}

/**
 * Where a task is in its round trip, which the flow animates: the task travels down to the agent (`handover`), the
 * agent works, its result travels back up (`returning`). The other phases stand still.
 */
export type FlowPhase =
  "handover" | "working" | "returning" | "queued" | "waiting" | "input" | "done" | "failed" | "stopped";

/** A delegated agent as the flow shows it: one task, alone or as an Orchestrator pair. */
export interface FlowAgent {
  readonly id: string;
  readonly title: string;
  readonly project: string;
  readonly status: TaskStatus;
  readonly phase: FlowPhase;
  readonly waitingFor: string | undefined;
  /** The single model, or the Orchestrator's planner. */
  readonly lead: FlowRole;
  readonly executor: FlowRole | undefined;
  readonly tokens: TokenUsage | undefined;
  readonly steps: number;
  readonly toolCalls: number;
  readonly activity: string | undefined;
  /** The last tool call is only a few seconds old. */
  readonly activityFresh: boolean;
  readonly elapsedSeconds: number | undefined;
  readonly fiveHourPct: number | undefined;
  readonly quotaPct: number | undefined;
  readonly commits: number | undefined;
}

export interface FlowPool {
  readonly name: string;
  readonly fiveHourPct: number | undefined;
  readonly fiveHourResetsAt: string | undefined;
  readonly fiveHourDisabled: boolean;
  readonly weeklyPct: number | undefined;
  readonly weeklyResetsAt: string | undefined;
  readonly exhausted: boolean;
}

export interface FlowModel {
  readonly now: number;
  readonly lead: string;
  readonly version: string;
  readonly agents: readonly FlowAgent[];
  readonly counts: {
    readonly running: number;
    readonly queued: number;
    readonly waiting: number;
    readonly today: number;
  };
  readonly pools: readonly FlowPool[];
  readonly hiddenAgents: number;
}

/** Finished tasks stay on the board this long, so the lead sees what just came back. */
const RECENT_MS = 30 * 60_000;
/** A task counts as being handed over this long after it starts, and its result as returning after it ends. */
const HANDOVER_MS = 8_000;
const RETURN_MS = 20_000;
const FRESH_MS = 3_000;
const MAX_AGENTS = 8;
/** Live agents come first, so the first row of cards shows the traffic. */
const PHASE_RANK: Readonly<Record<FlowPhase, number>> = {
  handover: 0,
  working: 0,
  returning: 0,
  input: 1,
  waiting: 2,
  queued: 2,
  failed: 3,
  done: 4,
  stopped: 5,
};

export function flowModel(
  records: readonly TaskRecord[],
  options: {
    readonly now: number;
    readonly quota: QuotaSnapshot | undefined;
    readonly version: string;
    readonly lead: string;
  },
): FlowModel {
  const { now } = options;
  const active = records.filter(
    (r) => r.status === "running" || r.status === "queued" || now - Date.parse(r.finishedAt ?? r.updatedAt) < RECENT_MS,
  );
  const shown = active
    .map((record) => ({ record, agent: agentOf(record, now) }))
    .sort(
      (a, b) =>
        PHASE_RANK[a.agent.phase] - PHASE_RANK[b.agent.phase] || b.record.createdAt.localeCompare(a.record.createdAt),
    )
    .slice(0, MAX_AGENTS)
    .map(({ agent }) => agent);
  const startOfDay = new Date(now);
  startOfDay.setHours(0, 0, 0, 0);
  return {
    now,
    lead: options.lead,
    version: options.version,
    agents: shown,
    hiddenAgents: active.length - shown.length,
    counts: {
      running: records.filter((r) => r.status === "running").length,
      queued: records.filter((r) => r.status === "queued" && !r.waiting).length,
      waiting: records.filter((r) => r.status === "queued" && r.waiting).length,
      today: records.filter((r) => Date.parse(r.createdAt) >= startOfDay.getTime()).length,
    },
    pools: (options.quota?.pools ?? []).map((pool) => {
      const weekly = pool.windows.find((w) => w.window === "weekly");
      const fiveHour = pool.windows.find((w) => w.window === "5h");
      return {
        name: pool.name,
        fiveHourPct:
          fiveHour?.remainingFraction !== undefined ? Math.round(fiveHour.remainingFraction * 100) : undefined,
        fiveHourResetsAt: fiveHour?.resetsAt,
        fiveHourDisabled: fiveHour?.disabled === true,
        weeklyPct: weekly?.remainingFraction !== undefined ? Math.round(weekly.remainingFraction * 100) : undefined,
        weeklyResetsAt: weekly?.resetsAt,
        exhausted: pool.windows.some(
          (w) => !w.disabled && w.remainingFraction !== undefined && w.remainingFraction <= 0,
        ),
      };
    }),
  };
}

function agentOf(record: TaskRecord, now: number): FlowAgent {
  const executor = record.orchestrator?.executor;
  const started = record.startedAt ? Date.parse(record.startedAt) : undefined;
  const ended = record.finishedAt ? Date.parse(record.finishedAt) : now;
  const used = weeklyShareUsed(record.quota);
  const used5h = fiveHourShareUsed(record.quota);
  const last = record.progress.lastTool;
  return {
    id: record.id,
    title: record.title,
    project: path.basename(record.workingDirectory),
    status: record.status,
    phase: phaseOf(record, now),
    waitingFor: record.status === "queued" ? record.waiting?.pool : undefined,
    lead: roleOf(record.model.label, record.effort),
    executor: executor ? roleOf(executor.label, executor.effort) : undefined,
    tokens: record.progress.usage ?? record.outcome?.usage,
    steps: record.progress.steps,
    toolCalls: record.progress.toolCalls,
    activity: last ? `${last.name}${last.summary && last.summary !== last.name ? ` ${last.summary}` : ""}` : undefined,
    activityFresh: last !== undefined && now - Date.parse(last.at) < FRESH_MS,
    elapsedSeconds: started !== undefined ? Math.max(0, Math.round((ended - started) / 1000)) : undefined,
    fiveHourPct: used5h ? Math.round(used5h.share * 1000) / 10 : undefined,
    quotaPct: used ? Math.round(used.share * 1000) / 10 : undefined,
    commits: record.verification?.kind === "git" ? record.verification.commits.length : undefined,
  };
}

export function phaseOf(record: TaskRecord, now: number): FlowPhase {
  switch (record.status) {
    case "running":
      return now - Date.parse(record.startedAt ?? record.updatedAt) < HANDOVER_MS ? "handover" : "working";
    case "queued":
      return record.waiting ? "waiting" : "queued";
    case "awaiting_input":
      return "input";
    case "cancelled":
      return "stopped";
    case "completed":
    case "failed":
    case "timed_out":
      if (now - Date.parse(record.finishedAt ?? record.updatedAt) < RETURN_MS) return "returning";
      return record.status === "completed" ? "done" : "failed";
  }
}

/** "Gemini 4 Neon (High)" → Neon, high. */
function roleOf(label: string, effort: string): FlowRole {
  const name = label
    .replace(/\s*\([^)]*\)$/, "")
    .replace(/^(Gemini|Claude)\s+/, "")
    .replace(/^\d+(\.\d+)*\s+/, "")
    .replace(/\s+\d+(\.\d+)*$/, "");
  return { name, effort };
}

// ── Layout ────────────────────────────────────────────────────────────────────────────────────────────────────────

const LEAD_H = 4;
const LINK = 4;
const BRIDGE_Y = LEAD_H + LINK;
const DROP = 2;
const CARD_H = 7;
const ROW_H = 1 + DROP + CARD_H + 1;
const MIN_CARD = 34;
const MAX_CARD = 46;
const GAP = 2;
const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

const s = (fg: number, extra: Omit<Style, "fg"> = {}): Style => ({ fg, ...extra });

/**
 * Draws the flow: the lead in the middle on top, an arrow down to Relay Bridge, and a branch from the bridge to every
 * agent. Traffic moves on the lines: a task travels down while it is handed over (●), a result travels back up (◆);
 * a working agent spins and a light runs along its card. `frame` drives the animation; `height` limits the rows of
 * cards (the rest are counted as hidden).
 */
export function renderFlow(model: FlowModel, width: number, frame: number, height = Number.POSITIVE_INFINITY): Canvas {
  const canvas = new Canvas(width);
  const cx = Math.floor(width / 2);
  const down = model.agents.some((a) => a.phase === "handover");
  const up = model.agents.some((a) => a.phase === "returning");
  const busy = model.agents.some((a) => isLive(a.phase));
  const bridgeH = 4 + Math.max(1, model.pools.length);
  const busY = BRIDGE_Y + bridgeH + 1;

  leadNode(canvas, cx, width, model.lead, frame, down || up);
  bridgeNode(canvas, cx, width, bridgeH, model, frame, down || up);
  const links: Link[] = [
    {
      path: route([cx, LEAD_H], [cx, BRIDGE_Y - 1]),
      tone: busy ? "lead" : "quiet",
      down,
      up,
      arrow: true,
    },
  ];
  const traffic = down && up ? "tasks out · results back" : down ? "handing over" : up ? "result coming back" : "";
  const label = traffic || (busy ? "agents at work" : "idle");
  canvas.text(cx + 3, LEAD_H + 1, label, s(busy ? PALETTE.muted : PALETTE.faint));

  if (model.agents.length === 0) {
    drawLinks(canvas, links, frame);
    canvas.put(cx, BRIDGE_Y + bridgeH, "┆", s(PALETTE.quiet));
    centered(canvas, cx, BRIDGE_Y + bridgeH + 2, [{ text: "No agents at work.", style: s(PALETTE.muted) }], width);
    centered(
      canvas,
      cx,
      BRIDGE_Y + bridgeH + 3,
      [{ text: "Delegate a task from Claude Code and it appears here, live.", style: s(PALETTE.faint) }],
      width,
    );
    return canvas;
  }

  canvas.put(cx, BRIDGE_Y + bridgeH - 1, "┬", s(PALETTE.bridge));
  const { slots, hidden, bottom } = layout(model.agents, width, height, busY);
  for (const slot of slots) {
    const path =
      slot.row === 0
        ? route([cx, busY - 1], [cx, busY], [slot.center, busY], [slot.center, slot.y - 1])
        : route(
            [cx, busY - 1],
            [cx, busY],
            [0, busY],
            [0, slot.y - DROP - 1],
            [slot.center, slot.y - DROP - 1],
            [slot.center, slot.y - 1],
          );
    links.push({
      path,
      tone: isLive(slot.agent.phase) ? "live" : slot.agent.phase === "waiting" ? "waiting" : "quiet",
      down: slot.agent.phase === "handover",
      up: slot.agent.phase === "returning",
      arrow: true,
    });
  }
  drawLinks(canvas, links, frame);
  for (const slot of slots) card(canvas, slot, frame);

  const more = model.hiddenAgents + hidden;
  if (more > 0) canvas.text(2, bottom, `+${more} more`, s(PALETTE.muted));
  if (bottom + 1 < height) legend(canvas, cx, bottom + 1, width);
  return canvas;
}

function isLive(phase: FlowPhase): boolean {
  return phase === "handover" || phase === "working" || phase === "returning";
}

interface Slot {
  readonly agent: FlowAgent;
  readonly row: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly center: number;
}

/** Rows of cards that fit the width (and the height, when known); a second row hangs off a trunk on the left. */
function layout(
  agents: readonly FlowAgent[],
  width: number,
  height: number,
  busY: number,
): { slots: Slot[]; hidden: number; bottom: number } {
  const cx = Math.floor(width / 2);
  const fit = Math.max(1, Math.floor((width - 2 + GAP) / (MIN_CARD + GAP)));
  const perRow = Math.max(1, Math.min(agents.length, fit));
  const maxRows = Math.max(1, Math.floor((height - busY - 1) / ROW_H));
  const rows = Math.min(Math.ceil(agents.length / perRow), maxRows);
  const shown = agents.slice(0, rows * perRow);
  const minX = rows > 1 ? 2 : 0;
  const w = Math.min(MAX_CARD, Math.floor((width - minX - (perRow - 1) * GAP) / perRow));
  const slots: Slot[] = [];
  for (let r = 0; r < rows; r++) {
    const row = shown.slice(r * perRow, (r + 1) * perRow);
    const rowW = row.length * w + (row.length - 1) * GAP;
    const startX = Math.max(minX, Math.min(cx - Math.floor(rowW / 2), width - rowW));
    const y = busY + r * ROW_H + DROP + 1;
    row.forEach((agent, i) => {
      const x = startX + i * (w + GAP);
      slots.push({ agent, row: r, x, y, w, center: x + Math.floor(w / 2) });
    });
  }
  return { slots, hidden: agents.length - shown.length, bottom: busY + rows * ROW_H - 1 };
}

// ── Lines and traffic ─────────────────────────────────────────────────────────────────────────────────────────────

type Point = readonly [x: number, y: number];
type Tone = "lead" | "live" | "waiting" | "quiet";

interface Link {
  readonly path: readonly Point[];
  readonly tone: Tone;
  /** A task travels down the line. */
  readonly down: boolean;
  /** A result travels up the line. */
  readonly up: boolean;
  readonly arrow: boolean;
}

const TONE_RANK: Readonly<Record<Tone, number>> = { quiet: 0, waiting: 1, live: 2, lead: 3 };
const TONE_COLOR: Readonly<Record<Tone, number>> = {
  lead: PALETTE.leadLine,
  live: PALETTE.line,
  waiting: PALETTE.faint,
  quiet: PALETTE.quiet,
};
const ARROW_COLOR: Readonly<Record<Tone, number>> = {
  lead: PALETTE.lead,
  live: PALETTE.agent,
  waiting: PALETTE.faint,
  quiet: PALETTE.quiet,
};

/** Every cell from one waypoint to the next; segments are straight. */
function route(...waypoints: Point[]): Point[] {
  const cells: Point[] = [waypoints[0]!];
  for (const [tx, ty] of waypoints.slice(1)) {
    let [x, y] = cells.at(-1)!;
    const dx = Math.sign(tx - x);
    const dy = Math.sign(ty - y);
    while (x !== tx || y !== ty) {
      x += dx;
      y += dy;
      cells.push([x, y]);
    }
  }
  return cells;
}

/**
 * Draws the lines, joined where they meet; a shared cell takes the liveliest tone. Then the arrowheads, then the
 * traffic: a bright head with a tail behind it, moving one cell a frame.
 */
function drawLinks(canvas: Canvas, links: readonly Link[], frame: number): void {
  const cells = new Map<string, { x: number; y: number; dirs: Set<string>; tone: Tone }>();
  for (const link of links) {
    link.path.forEach(([x, y], i) => {
      const key = `${x},${y}`;
      const cell = cells.get(key) ?? { x, y, dirs: new Set<string>(), tone: link.tone };
      if (TONE_RANK[link.tone] > TONE_RANK[cell.tone]) cell.tone = link.tone;
      for (const next of [link.path[i - 1], link.path[i + 1]]) {
        if (next) cell.dirs.add(next[0] > x ? "r" : next[0] < x ? "l" : next[1] > y ? "d" : "u");
      }
      cells.set(key, cell);
    });
  }
  for (const { x, y, dirs, tone } of cells.values()) {
    let ch = junction(dirs.has("u"), dirs.has("d"), dirs.has("l"), dirs.has("r"));
    if (tone === "waiting") ch = ch === "│" ? "┆" : ch === "─" ? "┄" : ch;
    canvas.put(x, y, ch, s(TONE_COLOR[tone]));
  }
  for (const link of links) {
    const end = link.path.at(-1)!;
    if (link.arrow) canvas.put(end[0], end[1], "▼", s(ARROW_COLOR[link.tone]));
  }
  for (const link of links) {
    const n = link.path.length;
    const spacing = Math.max(4, Math.min(7, n + 1));
    const tail = link.tone === "lead" ? PALETTE.leadText : PALETTE.agentText;
    for (let i = 0; i < n; i++) {
      if (link.down && mod(i - frame, spacing) === 0) packet(canvas, link.path, i, i - 1, "●", tail);
      if (link.up && mod(i + frame, spacing) === 0) packet(canvas, link.path, i, i + 1, "◆", PALETTE.okSoft);
    }
  }
}

function packet(canvas: Canvas, path: readonly Point[], head: number, tail: number, glyph: string, color: number) {
  const behind = path[tail];
  if (behind) canvas.put(behind[0], behind[1], "•", s(color));
  const [x, y] = path[head]!;
  canvas.put(x, y, glyph, s(PALETTE.packet, { bold: true }));
}

function mod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

/** The box-drawing character that joins lines from the given directions. */
function junction(up: boolean, down: boolean, left: boolean, right: boolean): string {
  const key = `${+up}${+down}${+left}${+right}`;
  const table: Readonly<Record<string, string>> = {
    "0101": "╭",
    "0110": "╮",
    "1001": "╰",
    "1010": "╯",
    "1100": "│",
    "0011": "─",
    "1101": "├",
    "1110": "┤",
    "0111": "┬",
    "1011": "┴",
    "1111": "┼",
    "1000": "│",
    "0100": "│",
    "0010": "─",
    "0001": "─",
  };
  return table[key] ?? " ";
}

// ── Text in styled pieces ─────────────────────────────────────────────────────────────────────────────────────────

interface Span {
  readonly text: string;
  readonly style?: Style;
}

function spans(canvas: Canvas, x: number, y: number, parts: readonly Span[], max: number): number {
  const end = x + max;
  let at = x;
  for (const part of parts) at = canvas.text(at, y, part.text, part.style, end - at);
  return at;
}

function spanWidth(parts: readonly Span[]): number {
  return parts.reduce((n, part) => n + [...part.text].length, 0);
}

function centered(canvas: Canvas, cx: number, y: number, parts: readonly Span[], max: number): void {
  const w = Math.min(spanWidth(parts), max);
  spans(canvas, cx - Math.floor(w / 2), y, parts, max);
}

// ── The lead and the bridge ───────────────────────────────────────────────────────────────────────────────────────

function leadNode(canvas: Canvas, cx: number, width: number, lead: string, frame: number, traffic: boolean): void {
  const w = Math.min(40, width - 2);
  const x = cx - Math.floor(w / 2);
  canvas.box(x, 0, w, LEAD_H, s(PALETTE.lead));
  const star = traffic && Math.floor(frame / 3) % 2 === 1 ? "✧" : "✦";
  centered(
    canvas,
    cx,
    1,
    [
      { text: `${star} `, style: s(PALETTE.lead, { bold: true }) },
      { text: lead, style: s(PALETTE.leadText, { bold: true }) },
    ],
    w - 4,
  );
  centered(canvas, cx, 2, [{ text: "lead · plans, reviews, integrates", style: s(PALETTE.muted) }], w - 4);
  canvas.put(cx, LEAD_H - 1, "┬", s(PALETTE.lead));
}

function bridgeNode(
  canvas: Canvas,
  cx: number,
  width: number,
  bridgeH: number,
  model: FlowModel,
  frame: number,
  traffic: boolean,
): void {
  const w = Math.min(68, width - 2);
  const x = cx - Math.floor(w / 2);
  canvas.box(x, BRIDGE_Y, w, bridgeH, s(PALETTE.bridge));
  const glyph = traffic && Math.floor(frame / 4) % 2 === 1 ? "⇆" : "⇄";
  centered(
    canvas,
    cx,
    BRIDGE_Y + 1,
    [
      { text: `${glyph} `, style: s(PALETTE.bridge, { bold: true }) },
      { text: `Relay Bridge ${model.version}`, style: s(PALETTE.bridgeText, { bold: true }) },
    ],
    w - 4,
  );
  const counts: [number, string][] = [
    [model.counts.running, "running"],
    [model.counts.queued, "queued"],
    [model.counts.waiting, "waiting for quota"],
    [model.counts.today, "today"],
  ];
  const countSpans = counts
    .filter(([n, label]) => n > 0 || label === "running" || label === "today")
    .flatMap(([n, label], i): Span[] => [
      ...(i > 0 ? [{ text: " · ", style: s(PALETTE.quiet) }] : []),
      { text: String(n), style: s(PALETTE.text, { bold: true }) },
      { text: ` ${label}`, style: s(PALETTE.muted) },
    ]);
  centered(canvas, cx, BRIDGE_Y + 2, countSpans, w - 4);
  if (model.pools.length === 0) {
    centered(canvas, cx, BRIDGE_Y + 3, [{ text: "quota: not read yet", style: s(PALETTE.faint) }], w - 4);
    return;
  }
  const inner = w - 4;
  const cells = inner >= 54 ? 6 : 4;
  const showReset = inner >= 52;
  model.pools.forEach((pool, i) => {
    centered(canvas, cx, BRIDGE_Y + 3 + i, poolMeters(pool, model.now, cells, showReset), inner);
  });
}

function poolLabel(name: string): string {
  return name.replace(/ models?$/i, "").replace(/Claude and GPT/i, "Claude/GPT");
}

function formatResetCountdown(resetsAt: string | undefined, now: number): string | undefined {
  if (!resetsAt) return undefined;
  const diffSec = Math.round((Date.parse(resetsAt) - now) / 1000);
  if (!Number.isFinite(diffSec) || diffSec <= 0) return undefined;
  if (diffSec < 3600) return `${Math.ceil(diffSec / 60)}m`;
  if (diffSec < 86_400) {
    const h = Math.floor(diffSec / 3600);
    const m = Math.floor((diffSec % 3600) / 60);
    return `${h}h${String(m).padStart(2, "0")}m`;
  }
  const d = Math.floor(diffSec / 86_400);
  const h = Math.floor((diffSec % 86_400) / 3600);
  return `${d}d${h}h`;
}

function windowMeter(
  label: string,
  pct: number | undefined,
  resetsAt: string | undefined,
  disabled: boolean,
  now: number,
  cells: number,
  showReset: boolean,
): Span[] {
  if (disabled) {
    return [
      { text: `${label} `, style: s(PALETTE.muted) },
      { text: "off", style: s(PALETTE.faint) },
    ];
  }
  const filled = pct === undefined ? 0 : Math.round((pct / 100) * cells);
  const exhausted = pct !== undefined && pct <= 0;
  const color = exhausted ? PALETTE.bad : pct !== undefined && pct < 25 ? PALETTE.warn : PALETTE.bridge;
  const countdown = showReset && pct !== undefined && pct < 100 ? formatResetCountdown(resetsAt, now) : undefined;
  return [
    { text: `${label} `, style: s(PALETTE.muted) },
    { text: "▰".repeat(filled), style: s(color) },
    { text: "▱".repeat(cells - filled), style: s(PALETTE.quiet) },
    { text: ` ${pct !== undefined ? `${pct}%` : "?"}`, style: s(exhausted ? PALETTE.bad : PALETTE.text) },
    ...(countdown ? [{ text: ` (${countdown})`, style: s(PALETTE.faint) }] : []),
  ];
}

/** "Gemini  5h ▰▰▰▰▱▱ 70% (4h49m) · 7d ▰▰▰▰▰▱ 92%": both rolling 5-hour and 7-day quota limits. */
function poolMeters(pool: FlowPool, now: number, cells: number, showReset: boolean): Span[] {
  return [
    { text: `${poolLabel(pool.name)}  `, style: s(pool.exhausted ? PALETTE.bad : PALETTE.text, { bold: true }) },
    ...windowMeter("5h", pool.fiveHourPct, pool.fiveHourResetsAt, pool.fiveHourDisabled, now, cells, showReset),
    { text: " · ", style: s(PALETTE.quiet) },
    ...windowMeter("7d", pool.weeklyPct, pool.weeklyResetsAt, false, now, cells, showReset),
  ];
}

// ── Agent cards ───────────────────────────────────────────────────────────────────────────────────────────────────

const PHASE_MARK: Readonly<Record<FlowPhase, { readonly mark: string; readonly color: number }>> = {
  handover: { mark: "⇣", color: PALETTE.agent },
  working: { mark: "", color: PALETTE.agent },
  returning: { mark: "⇡", color: PALETTE.ok },
  queued: { mark: "…", color: PALETTE.muted },
  waiting: { mark: "◔", color: PALETTE.warn },
  input: { mark: "?", color: PALETTE.warn },
  done: { mark: "✓", color: PALETTE.ok },
  failed: { mark: "✗", color: PALETTE.bad },
  stopped: { mark: "■", color: PALETTE.muted },
};

function headline(agent: FlowAgent): string {
  const failure = agent.status === "timed_out" ? "timed out" : "failed";
  switch (agent.phase) {
    case "handover":
      return "task received";
    case "working":
      return "working";
    case "returning":
      return agent.status === "completed" ? "result on its way" : `${failure} · report on its way`;
    case "queued":
      return "queued";
    case "waiting":
      return "waiting for quota";
    case "input":
      return "needs input";
    case "done":
      return "done";
    case "failed":
      return failure;
    case "stopped":
      return "cancelled";
  }
}

function activityOf(agent: FlowAgent): string {
  switch (agent.phase) {
    case "handover":
      return agent.activity ?? "reading the task, planning…";
    case "working":
      return agent.activity ?? "thinking…";
    case "returning":
      return "report travels back to the lead";
    case "queued":
      return "waits for a free slot";
    case "waiting":
      return `holds until the ${agent.waitingFor ?? "quota"} pool resets`;
    case "input":
      return "the agent asked a question";
    case "done":
      return agent.commits !== undefined
        ? `${agent.commits} commit${agent.commits === 1 ? "" : "s"} on its branch`
        : "report ready for the lead";
    case "failed":
      return "the report says why";
    case "stopped":
      return "stopped by the lead";
  }
}

function card(canvas: Canvas, slot: Slot, frame: number): void {
  const { agent, x, y, w } = slot;
  const live = isLive(agent.phase);
  const inner = w - 4;
  canvas.box(x, y, w, CARD_H, s(live ? PALETTE.agent : PALETTE.quiet));

  const phase = PHASE_MARK[agent.phase];
  const mark = agent.phase === "working" ? SPINNER[frame % SPINNER.length]! : phase.mark;
  const failed = agent.status !== "completed" && agent.phase === "returning";
  const elapsed =
    agent.elapsedSeconds !== undefined && agent.phase !== "handover" && agent.phase !== "queued"
      ? ` · ${formatDuration(agent.elapsedSeconds)}`
      : "";
  spans(
    canvas,
    x + 2,
    y,
    [
      { text: " " },
      { text: mark, style: s(failed ? PALETTE.bad : phase.color, { bold: true }) },
      { text: ` ${headline(agent)}`, style: s(live ? PALETTE.text : PALETTE.muted, { bold: live }) },
      { text: `${elapsed} `, style: s(PALETTE.faint) },
    ],
    inner,
  );

  canvas.text(x + 2, y + 1, agent.title, live ? s(PALETTE.text, { bold: true }) : s(PALETTE.muted), inner);
  roles(canvas, x + 2, y + 2, inner, agent, frame, live);
  spans(
    canvas,
    x + 2,
    y + 3,
    [
      { text: "▸ ", style: s(live ? PALETTE.agent : PALETTE.quiet) },
      { text: activityOf(agent), style: s(agent.activityFresh && live ? PALETTE.text : PALETTE.muted) },
    ],
    inner,
  );
  const number = s(live ? PALETTE.text : PALETTE.muted);
  const unit = s(PALETTE.faint);
  const t = agent.tokens;
  spans(
    canvas,
    x + 2,
    y + 4,
    t
      ? [
          { text: "↓", style: unit },
          { text: formatTokens(t.inputTokens), style: number },
          { text: "  ↑", style: unit },
          { text: formatTokens(t.outputTokens), style: number },
          ...(t.cacheReadTokens
            ? [
                { text: "  ⟳", style: unit },
                { text: formatTokens(t.cacheReadTokens), style: number },
                { text: " cached", style: unit },
              ]
            : []),
        ]
      : [{ text: "no tokens yet", style: unit }],
    inner,
  );
  const quotaFact =
    agent.fiveHourPct !== undefined && agent.quotaPct !== undefined
      ? `5h ${agent.fiveHourPct}% · 7d ${agent.quotaPct}%`
      : agent.quotaPct !== undefined
        ? `${agent.quotaPct}% of the week`
        : agent.fiveHourPct !== undefined
          ? `${agent.fiveHourPct}% of 5h`
          : undefined;
  const facts = [`${agent.steps} steps`, `${agent.toolCalls} tools`, quotaFact].filter(Boolean);
  canvas.text(x + 2, y + 5, facts.join(" · "), unit, inner);

  if (agent.phase === "working") scanner(canvas, x, y + CARD_H - 1, w, frame);
  const project = ` ${agent.project} `;
  if (project.length < inner) canvas.text(x + w - 2 - project.length, y + CARD_H - 1, project, s(PALETTE.faint));
}

/** A light that runs along the bottom border of a working card. */
function scanner(canvas: Canvas, x: number, y: number, w: number, frame: number): void {
  const inner = w - 2;
  const head = frame % (inner + SCANNER.length);
  SCANNER.forEach((color, i) => {
    const at = head - (SCANNER.length - 1 - i);
    if (at >= 0 && at < inner) canvas.put(x + 1 + at, y, "━", s(color));
  });
}

/** "◇ Neon high ─•─▶ ◆ Hydrogen high" for an Orchestrator pair; "● Carbon high · alone" for a single model. */
function roles(
  canvas: Canvas,
  x: number,
  y: number,
  width: number,
  agent: FlowAgent,
  frame: number,
  live: boolean,
): void {
  const name = s(live ? PALETTE.agentText : PALETTE.muted, { bold: live });
  const effort = s(live ? PALETTE.muted : PALETTE.faint);
  const role = (mark: string, r: FlowRole): Span[] => [
    { text: `${mark} ${r.name}`, style: name },
    { text: ` ${r.effort}`, style: effort },
  ];
  if (!agent.executor) {
    spans(canvas, x, y, [...role("●", agent.lead), { text: " · alone", style: s(PALETTE.faint) }], width);
    return;
  }
  const planner = role("◇", agent.lead);
  const executor = role("◆", agent.executor);
  // The hand-over arrow shrinks before a role name is cut
  const length = Math.max(1, Math.min(5, width - spanWidth(planner) - spanWidth(executor) - 3));
  const line = s(live ? PALETTE.line : PALETTE.quiet);
  const dot = agent.phase === "working" ? frame % length : -1;
  const arrow: Span[] = Array.from({ length }, (_, i) =>
    i === dot ? { text: "•", style: s(PALETTE.packet, { bold: true }) } : { text: "─", style: line },
  );
  spans(canvas, x, y, [...planner, { text: " " }, ...arrow, { text: "▶ ", style: line }, ...executor], width);
}

function legend(canvas: Canvas, cx: number, y: number, width: number): void {
  const item = (glyph: string, color: number, text: string): Span[] => [
    { text: glyph, style: s(color, { bold: true }) },
    { text: ` ${text}`, style: s(PALETTE.faint) },
  ];
  const gap: Span = { text: "   " };
  centered(
    canvas,
    cx,
    y,
    [
      ...item("●", PALETTE.agentText, "task going out"),
      gap,
      ...item("◆", PALETTE.okSoft, "result coming back"),
      gap,
      ...item("━", PALETTE.agent, "working"),
      gap,
      ...item("┄", PALETTE.faint, "waiting"),
    ],
    width,
  );
}
