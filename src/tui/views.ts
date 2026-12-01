import { STATS_VIEWS, type StatsView, type TimeWindow } from "../tasks/stats.js";
import { ESCAPE_SEQUENCE, GRADIENT, PALETTE, paint, type Style } from "./ansi.js";
import { Canvas } from "./canvas.js";

/** The entries of the start menu. */
export const MENU = [
  { id: "flow", title: "Live flow", detail: "watch the lead, Relay Bridge and every agent at work, live" },
  { id: "stats", title: "Statistics", detail: "usage, models, tasks, projects and days, from local records" },
] as const;
export type MenuChoice = (typeof MENU)[number]["id"];

const LOGO = [
  "╦═╗╔═╗╦  ╔═╗╦ ╦  ╔╗ ╦═╗╦╔╦╗╔═╗╔═╗",
  "╠╦╝║╣ ║  ╠═╣╚╦╝  ╠╩╗╠╦╝║ ║║║ ╦║╣ ",
  "╩╚═╚═╝╩═╝╩ ╩ ╩   ╚═╝╩╚═╩═╩╝╚═╝╚═╝",
];

/** The start menu: the logo in a gradient that slowly shifts, and the two views. */
export function renderMenu(selected: number, width: number, version: string, frame: number): Canvas {
  const canvas = new Canvas(width);
  const logoW = [...LOGO[0]!].length;
  const lx = Math.max(0, Math.floor((width - logoW) / 2));
  LOGO.forEach((line, y) =>
    [...line].forEach((ch, x) => {
      const shade = GRADIENT[Math.floor((x + frame / 2) / 5) % GRADIENT.length]!;
      canvas.put(lx + x, y + 1, ch, { fg: shade, bold: true });
    }),
  );
  const tagline = `delegate to Antigravity's agents, watch them work · ${version}`;
  canvas.text(Math.max(0, Math.floor((width - tagline.length) / 2)), 5, tagline, { fg: PALETTE.muted });
  const boxW = Math.min(64, width - 4);
  const bx = Math.max(0, Math.floor((width - boxW) / 2));
  MENU.forEach((item, i) => {
    const y = 7 + i * 4;
    const active = i === selected;
    const color: Style = { fg: active ? PALETTE.bridge : PALETTE.faint, bold: active };
    canvas.box(bx, y, boxW, 3, color);
    canvas.text(
      bx + 2,
      y + 1,
      `${active ? "▶" : " "} ${i + 1}  ${item.title}`,
      { fg: active ? PALETTE.text : PALETTE.muted, bold: active },
      18,
    );
    canvas.text(bx + 20, y + 1, item.detail, { fg: active ? PALETTE.muted : PALETTE.faint }, boxW - 22);
  });
  const hint = "↑↓ choose · enter open · 1/2 jump · q quit";
  canvas.text(Math.max(0, Math.floor((width - hint.length) / 2)), 7 + MENU.length * 4 + 1, hint, { fg: PALETTE.faint });
  return canvas;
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
