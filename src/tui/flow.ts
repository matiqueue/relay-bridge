import path from "node:path";
import type { QuotaSnapshot, TokenUsage } from "../providers/types.js";
import { weeklyShareUsed } from "../tasks/cost.js";
import { formatDuration, formatTokens } from "../tasks/stats.js";
import type { TaskRecord, TaskStatus } from "../tasks/types.js";
import { PALETTE, type Style } from "./ansi.js";
import { Canvas } from "./canvas.js";

/** One model in a role: "Neon high". */
export interface FlowRole {
  readonly name: string;
  readonly effort: string;
  readonly vendor: "Gemini" | "Claude" | "other";
}

/** A delegated agent as the flow shows it: one task, alone or as an Orchestrator pair. */
export interface FlowAgent {
  readonly id: string;
  readonly title: string;
  readonly project: string;
  readonly status: TaskStatus;
  readonly waitingFor: string | undefined;
  /** The single model, or the Orchestrator's planner. */
  readonly lead: FlowRole;
  readonly executor: FlowRole | undefined;
  readonly tokens: TokenUsage | undefined;
  readonly steps: number;
  readonly toolCalls: number;
  readonly activity: string | undefined;
  readonly elapsedSeconds: number | undefined;
  readonly quotaPct: number | undefined;
  readonly commits: number | undefined;
}

export interface FlowPool {
  readonly name: string;
  readonly weeklyPct: number | undefined;
  readonly exhausted: boolean;
}

export interface FlowModel {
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
const MAX_AGENTS = 8;
const RANK: Readonly<Record<TaskStatus, number>> = {
  running: 0,
  queued: 1,
  awaiting_input: 2,
  failed: 3,
  timed_out: 3,
  completed: 4,
  cancelled: 5,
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
  const shown = [...active]
    .sort((a, b) => RANK[a.status] - RANK[b.status] || b.createdAt.localeCompare(a.createdAt))
    .slice(0, MAX_AGENTS);
  const startOfDay = new Date(now);
  startOfDay.setHours(0, 0, 0, 0);
  return {
    lead: options.lead,
    version: options.version,
    agents: shown.map((r) => agentOf(r, now)),
    hiddenAgents: active.length - shown.length,
    counts: {
      running: records.filter((r) => r.status === "running").length,
      queued: records.filter((r) => r.status === "queued" && !r.waiting).length,
      waiting: records.filter((r) => r.status === "queued" && r.waiting).length,
      today: records.filter((r) => Date.parse(r.createdAt) >= startOfDay.getTime()).length,
    },
    pools: (options.quota?.pools ?? []).map((pool) => {
      const weekly = pool.windows.find((w) => w.window === "weekly");
      return {
        name: pool.name,
        weeklyPct: weekly?.remainingFraction !== undefined ? Math.round(weekly.remainingFraction * 100) : undefined,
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
  return {
    id: record.id,
    title: record.title,
    project: path.basename(record.workingDirectory),
    status: record.status,
    waitingFor: record.status === "queued" ? record.waiting?.pool : undefined,
    lead: roleOf(record.model.label, record.effort),
    executor: executor ? roleOf(executor.label, executor.effort) : undefined,
    tokens: record.progress.usage ?? record.outcome?.usage,
    steps: record.progress.steps,
    toolCalls: record.progress.toolCalls,
    activity: record.progress.lastTool
      ? `${record.progress.lastTool.name}${record.progress.lastTool.summary && record.progress.lastTool.summary !== record.progress.lastTool.name ? ` ${record.progress.lastTool.summary}` : ""}`
      : undefined,
    elapsedSeconds: started !== undefined ? Math.max(0, Math.round((ended - started) / 1000)) : undefined,
    quotaPct: used ? Math.round(used.share * 1000) / 10 : undefined,
    commits: record.verification?.kind === "git" ? record.verification.commits.length : undefined,
  };
}

/** "Gemini 4 Neon (High)" → Neon, high; the vendor colors the role. */
function roleOf(label: string, effort: string): FlowRole {
  const vendor = label.startsWith("Gemini") ? "Gemini" : label.startsWith("Claude") ? "Claude" : "other";
  const name = label
    .replace(/\s*\([^)]*\)$/, "")
    .replace(/^(Gemini|Claude)\s+/, "")
    .replace(/^\d+(\.\d+)*\s+/, "")
    .replace(/\s+\d+(\.\d+)*$/, "");
  return { name, effort, vendor };
}

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const STATUS_STYLE: Readonly<Record<TaskStatus, number>> = {
  running: PALETTE.running,
  queued: PALETTE.queued,
  awaiting_input: PALETTE.accent,
  completed: PALETTE.done,
  failed: PALETTE.failed,
  timed_out: PALETTE.stopped,
  cancelled: PALETTE.stopped,
};
const CARD_HEIGHT = 7;
const GAP = 2;

const s = (fg: number, extra: Omit<Style, "fg"> = {}): Style => ({ fg, ...extra });

/**
 * Draws the flow: the lead feeds Relay Bridge, which branches out to every agent; an Orchestrator agent shows its
 * planner handing over to its executor. `frame` drives the animation of everything that is running.
 */
export function renderFlow(model: FlowModel, width: number, frame: number): Canvas {
  const canvas = new Canvas(width);
  const cx = Math.floor(width / 2);
  const busy = model.counts.running > 0;

  // The lead
  const leadW = Math.min(44, width - 2);
  const leadX = cx - Math.floor(leadW / 2);
  canvas.box(leadX, 0, leadW, 4, s(PALETTE.lead, { bold: true }));
  canvas.text(leadX + 2, 1, `◆ ${model.lead}`, s(PALETTE.lead, { bold: true }), leadW - 4);
  canvas.text(leadX + 2, 2, "lead · plans, reviews, integrates", s(PALETTE.muted), leadW - 4);
  canvas.put(cx, 3, "┬", s(PALETTE.lead));
  trunk(canvas, cx, 4, 5, busy, frame, PALETTE.lead);

  // Relay Bridge
  const bridgeW = Math.min(56, width - 2);
  const bridgeX = cx - Math.floor(bridgeW / 2);
  canvas.box(bridgeX, 6, bridgeW, 5, s(PALETTE.bridge, { bold: true }));
  canvas.put(cx, 6, "┴", s(PALETTE.bridge));
  canvas.text(bridgeX + 2, 7, `⇄ Relay Bridge ${model.version}`, s(PALETTE.bridge, { bold: true }), bridgeW - 4);
  const counts = [
    `${model.counts.running} running`,
    model.counts.queued > 0 ? `${model.counts.queued} queued` : undefined,
    model.counts.waiting > 0 ? `${model.counts.waiting} waiting for quota` : undefined,
    `${model.counts.today} today`,
  ].filter(Boolean);
  canvas.text(bridgeX + 2, 8, counts.join(" · "), s(PALETTE.text), bridgeW - 4);
  let px = bridgeX + 2;
  for (const pool of model.pools) {
    const label = `${pool.name.replace(/ models?$/i, "")} ${pool.weeklyPct !== undefined ? `${pool.weeklyPct}%` : "?"}`;
    px = meter(canvas, px, 9, label, pool.weeklyPct, pool.exhausted, bridgeX + bridgeW - 2) + 2;
  }
  if (model.pools.length === 0) canvas.text(bridgeX + 2, 9, "quota: not read yet", s(PALETTE.faint), bridgeW - 4);

  if (model.agents.length === 0) {
    canvas.put(cx, 11, "│", s(PALETTE.faint));
    canvas.text(cx - 24, 12, "No agents at work. Delegate a task from Claude Code", s(PALETTE.muted));
    canvas.text(cx - 24, 13, "and it appears here, live.", s(PALETTE.muted));
    return canvas;
  }

  // Branches to the agents: one bus per row of cards; further rows hang off a side trunk at the left edge
  canvas.put(cx, 10, "┬", s(PALETTE.bridge));
  trunk(canvas, cx, 11, 11, busy, frame, PALETTE.bridge);
  const multiRow = model.agents.length > 1;
  const cardW = Math.max(28, Math.min(40, width - 4));
  const perRow = Math.max(1, Math.floor((width - 3 + GAP) / (cardW + GAP)));
  const rows: FlowAgent[][] = [];
  for (let i = 0; i < model.agents.length; i += perRow) rows.push(model.agents.slice(i, i + perRow));
  const sideTrunk = multiRow && rows.length > 1;
  let y = 12;
  rows.forEach((row, r) => {
    const rowW = row.length * cardW + (row.length - 1) * GAP;
    const startX = Math.max(sideTrunk ? 2 : 1, cx - Math.floor(rowW / 2));
    const centers = row.map((_, i) => startX + i * (cardW + GAP) + Math.floor(cardW / 2));
    const last = r === rows.length - 1;
    const ups = new Set<number>(r === 0 ? [cx] : [0]);
    const downs = new Set<number>(centers);
    if (sideTrunk && !last) downs.add(0);
    const xs = [...ups, ...downs];
    const left = Math.min(...xs);
    const right = Math.max(...xs);
    for (let x = left; x <= right; x++) {
      canvas.put(x, y, junction(ups.has(x), downs.has(x), x > left, x < right), s(PALETTE.bridge));
    }
    row.forEach((agent, i) => {
      const running = agent.status === "running";
      const tip = running ? (Math.floor(frame / 3) % 2 === 0 ? "▼" : "▽") : "│";
      canvas.put(centers[i]!, y + 1, tip, s(running ? PALETTE.running : PALETTE.faint, { bold: running }));
      card(canvas, startX + i * (cardW + GAP), y + 2, cardW, agent, frame);
    });
    if (sideTrunk && !last) trunk(canvas, 0, y + 1, y + CARD_HEIGHT + 2, busy, frame, PALETTE.bridge);
    y += CARD_HEIGHT + 3;
  });
  if (model.hiddenAgents > 0) canvas.text(2, y - 1, `+${model.hiddenAgents} more`, s(PALETTE.muted));
  return canvas;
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

/** A vertical connector; while agents work, a pulse travels down it. */
function trunk(canvas: Canvas, x: number, y1: number, y2: number, busy: boolean, frame: number, color: number): void {
  const length = y2 - y1 + 1;
  for (let y = y1; y <= y2; y++) {
    const pulse = busy && (frame + (y - y1)) % Math.max(3, length + 1) === 0;
    canvas.put(x, y, pulse ? "●" : "│", s(pulse ? PALETTE.running : color, { bold: pulse }));
  }
}

/** "Gemini ▰▰▰▱▱ 42%": the share of a pool's weekly limit that is left. */
function meter(
  canvas: Canvas,
  x: number,
  y: number,
  label: string,
  pct: number | undefined,
  exhausted: boolean,
  limit: number,
): number {
  const cells = 6;
  const filled = pct === undefined ? 0 : Math.round((pct / 100) * cells);
  const color = exhausted ? PALETTE.failed : pct !== undefined && pct < 25 ? PALETTE.waiting : PALETTE.done;
  const name = label.split(" ").slice(0, -1).join(" ");
  let at = canvas.text(x, y, `${name} `, s(PALETTE.muted), limit - x);
  for (let i = 0; i < cells && at < limit; i++)
    canvas.put(at++, y, i < filled ? "▰" : "▱", s(i < filled ? color : PALETTE.faint));
  return canvas.text(at, y, ` ${label.split(" ").at(-1)}`, s(color, { bold: exhausted }), Math.max(0, limit - at));
}

function card(canvas: Canvas, x: number, y: number, w: number, agent: FlowAgent, frame: number): void {
  const running = agent.status === "running";
  const waiting = agent.waitingFor !== undefined;
  const base = waiting ? PALETTE.waiting : STATUS_STYLE[agent.status];
  const border = running && Math.floor(frame / 4) % 2 === 1 ? PALETTE.runningPulse : base;
  const statusText = running
    ? `${SPINNER[frame % SPINNER.length]} running ${formatDuration(agent.elapsedSeconds)}`
    : waiting
      ? "⏸ waiting for quota"
      : `${statusMark(agent.status)} ${agent.status.replace("_", " ")}${agent.elapsedSeconds !== undefined && agent.status !== "queued" ? ` ${formatDuration(agent.elapsedSeconds)}` : ""}`;
  canvas.box(x, y, w, CARD_HEIGHT, s(border, { bold: running }), { text: statusText, style: s(base, { bold: true }) });
  const inner = w - 4;
  canvas.text(x + 2, y + 1, agent.title, s(PALETTE.text, { bold: true }), inner);
  roles(canvas, x + 2, y + 2, inner, agent, frame);
  const activity = waiting
    ? `waits for the ${agent.waitingFor} quota`
    : running
      ? (agent.activity ?? "starting…")
      : agent.commits !== undefined
        ? `${agent.commits} commit${agent.commits === 1 ? "" : "s"} on its branch`
        : (agent.activity ?? "");
  canvas.text(x + 2, y + 3, `▸ ${activity}`, s(running ? PALETTE.running : PALETTE.muted), inner);
  const t = agent.tokens;
  if (t) {
    let at = canvas.text(x + 2, y + 4, `↓${formatTokens(t.inputTokens)} `, s(PALETTE.gemini), inner);
    at = canvas.text(at, y + 4, `↑${formatTokens(t.outputTokens)} `, s(PALETTE.accent), x + 2 + inner - at);
    if (t.cacheReadTokens)
      canvas.text(at, y + 4, `⟳${formatTokens(t.cacheReadTokens)} cached`, s(PALETTE.muted), x + 2 + inner - at);
  } else {
    canvas.text(x + 2, y + 4, "no tokens yet", s(PALETTE.faint), inner);
  }
  const facts = [
    `${agent.steps} steps`,
    `${agent.toolCalls} tools`,
    agent.quotaPct !== undefined ? `${agent.quotaPct}% wk` : undefined,
  ].filter(Boolean);
  canvas.text(x + 2, y + 5, facts.join(" · "), s(PALETTE.muted), inner);
  const project = ` ${agent.project} `;
  if (project.length < inner) canvas.text(x + w - 2 - project.length, y + CARD_HEIGHT - 1, project, s(PALETTE.faint));
}

/** "◇ Neon high ──•─▶ ◆ Hydrogen high" for an Orchestrator pair; "● Carbon high · alone" for a single model. */
function roles(canvas: Canvas, x: number, y: number, width: number, agent: FlowAgent, frame: number): void {
  const end = x + width;
  const color = (role: FlowRole) => (role.vendor === "Claude" ? PALETTE.claude : PALETTE.gemini);
  if (!agent.executor) {
    const at = canvas.text(
      x,
      y,
      `● ${agent.lead.name} ${agent.lead.effort}`,
      s(color(agent.lead), { bold: true }),
      width,
    );
    canvas.text(at, y, " · alone", s(PALETTE.muted), Math.max(0, end - at));
    return;
  }
  const planner = `◇ ${agent.lead.name} ${agent.lead.effort} `;
  const executor = `◆ ${agent.executor.name} ${agent.executor.effort}`;
  // The hand-over arrow shrinks before a role name is cut
  const room = width - planner.length - executor.length - 2;
  let at = canvas.text(x, y, planner, s(color(agent.lead), { bold: true }), width);
  const arrow = Array.from({ length: Math.max(1, Math.min(4, room)) }, () => "─");
  if (agent.status === "running") arrow[frame % arrow.length] = "•";
  at = canvas.text(
    at,
    y,
    `${arrow.join("")}▶ `,
    s(agent.status === "running" ? PALETTE.running : PALETTE.faint),
    Math.max(0, end - at),
  );
  canvas.text(at, y, executor, s(color(agent.executor), { bold: true }), Math.max(0, end - at));
}

const STATUS_MARK: Readonly<Record<TaskStatus, string>> = {
  running: "●",
  queued: "…",
  awaiting_input: "?",
  completed: "✓",
  failed: "✗",
  timed_out: "■",
  cancelled: "■",
};

function statusMark(status: TaskStatus): string {
  return STATUS_MARK[status];
}
