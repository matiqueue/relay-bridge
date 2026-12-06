import { STATS_VIEWS, type StatsView, type TimeWindow } from "../tasks/stats.js";
import { ESCAPE_SEQUENCE, GRADIENT, PALETTE, paint, type Style } from "./ansi.js";
import { Canvas } from "./canvas.js";

/** The entries of the start menu. */
export const MENU = [
  {
    id: "flow",
    glyph: "⇄",
    title: "Live flow",
    detail: "Watch the lead, Relay Bridge and every agent at work, live",
  },
  {
    id: "stats",
    glyph: "▤",
    title: "Statistics",
    detail: "Usage, models, tasks, projects and daily trends from local records",
  },
] as const;
export type MenuChoice = (typeof MENU)[number]["id"];

export interface MenuSummary {
  readonly running: number;
  readonly queued: number;
  readonly totalTasks: number;
  readonly fiveHourPct: number | undefined;
  readonly weeklyPct: number | undefined;
}

const LOGO = [
  "█▀▀▄ █▀▀▀ █    ▄▀▀▄ █   █   █▀▀▄ █▀▀▄ ▀█▀ █▀▀▄ ▄▀▀▀ █▀▀▀",
  "█▄▄▀ █▀▀  █    █▄▄█  ▀▄▀    █▄▄▀ █▄▄▀  █  █  █ █ ▀█ █▀▀ ",
  "█ ▀▄ █▄▄▄ █▄▄▄ █  █   █     █▄▄▀ █ ▀▄ ▄█▄ █▄▄▀ ▀▄▄█ █▄▄▄",
];

function wrapText(text: string, maxWidth: number): string[] {
  if (maxWidth <= 4) return [text.slice(0, Math.max(1, maxWidth))];
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word.length > maxWidth ? word.slice(0, maxWidth) : word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function drawCenteredSpans(
  canvas: Canvas,
  y: number,
  width: number,
  parts: readonly { readonly text: string; readonly style?: Style }[],
): void {
  const total = parts.reduce((sum, part) => sum + [...part.text].length, 0);
  let x = Math.max(0, Math.floor((width - Math.min(total, width)) / 2));
  const limit = Math.min(width, x + total);
  for (const part of parts) {
    if (x >= limit) break;
    x = canvas.text(x, y, part.text, part.style, limit - x);
  }
}

function quotaTone(pct: number | undefined): number {
  if (pct === undefined) return PALETTE.faint;
  if (pct <= 0) return PALETTE.bad;
  if (pct < 25) return PALETTE.warn;
  return PALETTE.bridge;
}

/** The start menu: crisp block wordmark, live status strip, and two dashboard cards. */
export function renderMenu(
  selected: number,
  width: number,
  version: string,
  frame: number,
  summary?: MenuSummary,
): Canvas {
  const canvas = new Canvas(width);
  const logoW = [...LOGO[0]!].length;
  let y = 1;

  if (width >= logoW + 2) {
    const lx = Math.floor((width - logoW) / 2);
    LOGO.forEach((line, row) =>
      [...line].forEach((ch, col) => {
        if (ch === " ") return;
        const shade = GRADIENT[Math.floor((col + frame / 3) / 6) % GRADIENT.length]!;
        canvas.put(lx + col, y + row, ch, { fg: shade, bold: true });
      }),
    );
    y += LOGO.length + 1;
  } else {
    drawCenteredSpans(canvas, y, width, [
      { text: "⇄ ", style: { fg: PALETTE.bridge, bold: true } },
      { text: "RELAY BRIDGE", style: { fg: PALETTE.leadText, bold: true } },
    ]);
    y += 2;
  }

  const taglineText = width >= 50 ? "Antigravity Orchestrator & Agent Bridge" : "Antigravity Agent Bridge";
  drawCenteredSpans(canvas, y, width, [
    { text: taglineText, style: { fg: PALETTE.muted } },
    { text: ` · v${version}`, style: { fg: PALETTE.faint } },
  ]);
  y += 1;

  if (summary) {
    const activityParts: { text: string; style?: Style }[] = [
      summary.running > 0
        ? { text: `● ${summary.running} running`, style: { fg: PALETTE.ok, bold: true } }
        : { text: "○ idle", style: { fg: PALETTE.faint } },
      ...(summary.queued > 0
        ? [
            { text: " · ", style: { fg: PALETTE.quiet } },
            { text: `${summary.queued} queued`, style: { fg: PALETTE.warn } },
          ]
        : []),
      { text: " · ", style: { fg: PALETTE.quiet } },
      { text: `${summary.totalTasks} task${summary.totalTasks === 1 ? "" : "s"}`, style: { fg: PALETTE.muted } },
    ];
    const quotaParts: { text: string; style?: Style }[] = [];
    if (summary.fiveHourPct !== undefined || summary.weeklyPct !== undefined) {
      quotaParts.push({ text: "Gemini ", style: { fg: PALETTE.muted } });
      if (summary.fiveHourPct !== undefined) {
        quotaParts.push({
          text: `5h ${summary.fiveHourPct}%`,
          style: { fg: quotaTone(summary.fiveHourPct), bold: true },
        });
        if (summary.weeklyPct !== undefined) quotaParts.push({ text: " · ", style: { fg: PALETTE.quiet } });
      }
      if (summary.weeklyPct !== undefined) {
        quotaParts.push({ text: `7d ${summary.weeklyPct}%`, style: { fg: quotaTone(summary.weeklyPct), bold: true } });
      }
    }
    const combined =
      quotaParts.length > 0
        ? [...activityParts, { text: " · ", style: { fg: PALETTE.quiet } }, ...quotaParts]
        : activityParts;
    const combinedWidth = combined.reduce((sum, p) => sum + [...p.text].length, 0);
    if (combinedWidth <= width - 2 || quotaParts.length === 0) {
      drawCenteredSpans(canvas, y, width, combined);
    } else {
      drawCenteredSpans(canvas, y, width, activityParts);
      y += 1;
      drawCenteredSpans(canvas, y, width, quotaParts);
    }
  } else {
    const ruleW = Math.min(44, Math.max(12, width - 8));
    canvas.hline(Math.floor((width - ruleW) / 2), Math.floor((width + ruleW) / 2) - 1, y, "─", { fg: PALETTE.quiet });
  }
  y += 2;

  const sideBySide = width >= 82;
  if (sideBySide) {
    const gap = 2;
    const cardW = Math.min(39, Math.floor((width - 4 - gap) / 2));
    const cardH = 6;
    const startX = Math.floor((width - (cardW * 2 + gap)) / 2);
    MENU.forEach((item, i) => {
      const active = i === selected;
      const cx = startX + i * (cardW + gap);
      drawMenuCard(canvas, cx, y, cardW, cardH, i, item, active, summary);
    });
    y += cardH + 1;
  } else {
    const cardW = Math.min(60, width - 4);
    const cardH = 5;
    const cx = Math.max(0, Math.floor((width - cardW) / 2));
    MENU.forEach((item, i) => {
      const active = i === selected;
      drawMenuCard(canvas, cx, y + i * (cardH + 1), cardW, cardH, i, item, active, summary);
    });
    y += MENU.length * (cardH + 1);
  }

  drawCenteredSpans(canvas, y, width, [
    { text: sideBySide ? "←→ / ↑↓ select" : "↑↓ select", style: { fg: PALETTE.faint } },
    { text: " · ", style: { fg: PALETTE.quiet } },
    { text: "Enter open", style: { fg: PALETTE.faint } },
    { text: " · ", style: { fg: PALETTE.quiet } },
    { text: "1 / 2 jump", style: { fg: PALETTE.faint } },
    { text: " · ", style: { fg: PALETTE.quiet } },
    { text: "q quit", style: { fg: PALETTE.faint } },
  ]);
  return canvas;
}

function drawMenuCard(
  canvas: Canvas,
  x: number,
  y: number,
  w: number,
  h: number,
  index: number,
  item: (typeof MENU)[number],
  active: boolean,
  summary: MenuSummary | undefined,
): void {
  const border: Style = active ? { fg: PALETTE.bridge, bold: true } : { fg: PALETTE.quiet };
  const titleStyle: Style = active ? { fg: PALETTE.text, bold: true } : { fg: PALETTE.muted };
  const header = `${active ? "▶" : " "} ${index + 1}  ${item.title}`;
  canvas.box(x, y, w, h, border, { text: header, style: titleStyle });

  const inner = w - 4;
  const wrapped = wrapText(item.detail, inner);
  wrapped.slice(0, Math.max(1, h - 3)).forEach((line, idx) => {
    canvas.text(x + 2, y + 1 + idx, line, { fg: active ? PALETTE.text : PALETTE.muted }, inner);
  });

  const badge =
    item.id === "flow"
      ? summary
        ? `${item.glyph} ${summary.running > 0 ? `${summary.running} active now` : "ready for tasks"}`
        : `${item.glyph} live diagram`
      : summary
        ? `${item.glyph} ${summary.totalTasks} recorded task${summary.totalTasks === 1 ? "" : "s"}`
        : `${item.glyph} local breakdown`;
  const footerY = y + h - 2;
  canvas.text(x + 2, footerY, badge, { fg: active ? PALETTE.agentText : PALETTE.faint }, Math.max(0, inner - 11));
  const action = active ? "Enter ↵" : `[${index + 1}]`;
  if (inner > action.length + 2) {
    canvas.text(x + w - 2 - action.length, footerY, action, {
      fg: active ? PALETTE.bridge : PALETTE.faint,
      bold: active,
    });
  }
}

const WINDOWS: readonly { readonly key: string; readonly window: TimeWindow }[] = [
  { key: "t", window: { kind: "today", label: "today" } },
  { key: "w", window: { kind: "days", count: 7, label: "last 7d" } },
  { key: "a", window: { kind: "all", label: "all time" } },
];

/** The time windows the statistics view switches between, by key. */
export function windowForKey(key: string): TimeWindow | undefined {
  return WINDOWS.find((w) => w.key === key)?.window;
}

/** A view of the statistics: the tabs, the chosen window, then the table, scrolled. */
export function renderStats(
  table: readonly string[],
  view: StatsView,
  window: TimeWindow,
  width: number,
  height: number,
  scroll: number,
  color: boolean,
): string[] {
  const accent: Style = { fg: PALETTE.bridge, bold: true };
  const tabs = STATS_VIEWS.filter((v) => v !== "full")
    .map((v) => paint(` ${v} `, v === view ? accent : { fg: PALETTE.muted }, color))
    .join(paint("│", { fg: PALETTE.quiet }, color));
  const windows = WINDOWS.map(({ key, window: w }) =>
    paint(`[${key}] ${w.label}`, w.label === window.label ? accent : { fg: PALETTE.faint }, color),
  ).join("  ");
  const body = table.map((line, i) => colorizeTableLine(line, i, table[i + 1], color));
  const visible = Math.max(1, height - 4);
  const top = Math.max(0, Math.min(scroll, body.length - visible));
  return [
    `${paint("Statistics", { fg: PALETTE.text, bold: true }, color)}  ${tabs}`,
    windows,
    "",
    ...body.slice(top, top + visible).map((line) => clip(line, width)),
  ];
}

const SEPARATOR = /^[─━]+\s*$/;

/** One accent (the bars and the chosen tab), greys for the rest; the numbers keep the terminal's own color. */
function colorizeTableLine(line: string, index: number, next: string | undefined, color: boolean): string {
  if (!color) return line;
  if (index === 0) return paint(line, { fg: PALETTE.text, bold: true }, color);
  if (SEPARATOR.test(line)) return paint(line, { fg: PALETTE.quiet }, color);
  if (next !== undefined && SEPARATOR.test(next)) return paint(line, { fg: PALETTE.muted, bold: true }, color);
  return line
    .replace(/█+/g, (bar) => paint(bar, { fg: PALETTE.bridge }, color))
    .replace(/░+/g, (bar) => paint(bar, { fg: PALETTE.quiet }, color))
    .replace(/^(\w[\w ]*:)/, (label) => paint(label, { fg: PALETTE.muted }, color));
}

const LEADING_ESCAPE = new RegExp(`^${ESCAPE_SEQUENCE}`);

/** Cuts a styled line to the width, keeping its escape codes. */
function clip(line: string, width: number): string {
  let visible = 0;
  let out = "";
  for (let i = 0; i < line.length;) {
    const escape = LEADING_ESCAPE.exec(line.slice(i));
    if (escape) {
      out += escape[0];
      i += escape[0].length;
      continue;
    }
    const ch = String.fromCodePoint(line.codePointAt(i)!);
    if (visible >= width) break;
    out += ch;
    visible++;
    i += ch.length;
  }
  return out;
}
