/**
 * Colors and styles for the terminal UI. 256-color codes (not truecolor) so every common terminal, macOS Terminal
 * included, shows the same palette. NO_COLOR and a stream that is not a terminal turn colors off; FORCE_COLOR turns
 * them on.
 */
export interface Style {
  /** A 256-color palette index. */
  readonly fg?: number;
  readonly bold?: boolean;
  readonly dim?: boolean;
}

export const PALETTE = {
  lead: 141,
  bridge: 75,
  running: 51,
  runningPulse: 39,
  waiting: 221,
  queued: 246,
  done: 78,
  failed: 203,
  stopped: 209,
  text: 252,
  muted: 244,
  faint: 239,
  accent: 213,
  gemini: 75,
  claude: 177,
} as const;

/** The logo's gradient, left to right. */
export const GRADIENT = [141, 135, 99, 63, 69, 75, 81, 87] as const;

/** The escape character; patterns are built from it, so no control character sits in a regex literal. */
export const ESC = String.fromCharCode(27);
export const RESET = `${ESC}[0m`;

export function sgr(style: Style | undefined): string {
  if (!style) return "";
  const codes: string[] = [];
  if (style.bold) codes.push("1");
  if (style.dim) codes.push("2");
  if (style.fg !== undefined) codes.push(`38;5;${style.fg}`);
  return codes.length > 0 ? `${ESC}[${codes.join(";")}m` : "";
}

export function paint(text: string, style: Style | undefined, color: boolean): string {
  const open = color ? sgr(style) : "";
  return open ? `${open}${text}${RESET}` : text;
}

/** One escape sequence (colors, cursor), at the start of a string with `^`. */
export const ESCAPE_SEQUENCE = `${ESC}\\[[0-9;?]*[A-Za-z]`;
const ANSI = new RegExp(ESCAPE_SEQUENCE, "g");

export function stripAnsi(text: string): string {
  return text.replace(ANSI, "");
}

/** Columns a string takes; the UI only uses single-width characters. */
export function visibleWidth(text: string): number {
  return [...stripAnsi(text)].length;
}

export function useColor(stream: { readonly isTTY?: boolean }, env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== "") return false;
  if (env.FORCE_COLOR !== undefined && env.FORCE_COLOR !== "0") return true;
  return stream.isTTY === true;
}
