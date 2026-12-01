import { ESC, RESET, sgr, type Style } from "./ansi.js";

const TRAILING_BLANKS = new RegExp(` +(${ESC}\\[0m)?$`);

interface Cell {
  readonly ch: string;
  readonly style: Style | undefined;
}

/**
 * A grid of styled characters that views draw boxes, lines and text on, then turn into lines of the terminal. Drawing
 * outside the width is clipped; rows grow on demand. Every character is one column wide.
 */
export class Canvas {
  private readonly rows: Cell[][] = [];

  constructor(readonly width: number) {}

  get height(): number {
    return this.rows.length;
  }

  put(x: number, y: number, ch: string, style?: Style): void {
    if (x < 0 || x >= this.width || y < 0) return;
    while (this.rows.length <= y) this.rows.push([]);
    const row = this.rows[y]!;
    while (row.length <= x) row.push({ ch: " ", style: undefined });
    row[x] = { ch, style };
  }

  /** Writes text from x, cut to `max` columns with an ellipsis. Returns the column after the text. */
  text(x: number, y: number, text: string, style?: Style, max = this.width - x): number {
    if (max <= 0) return x;
    const chars = [...text];
    const shown = chars.length > max ? [...chars.slice(0, Math.max(0, max - 1)), "…"] : chars;
    shown.forEach((ch, i) => this.put(x + i, y, ch, style));
    return x + shown.length;
  }

  hline(x1: number, x2: number, y: number, ch: string, style?: Style): void {
    for (let x = Math.min(x1, x2); x <= Math.max(x1, x2); x++) this.put(x, y, ch, style);
  }

  vline(x: number, y1: number, y2: number, ch: string, style?: Style): void {
    for (let y = Math.min(y1, y2); y <= Math.max(y1, y2); y++) this.put(x, y, ch, style);
  }

  /** A rounded box; an optional title sits in the top border. */
  box(x: number, y: number, w: number, h: number, style?: Style, title?: { text: string; style?: Style }): void {
    if (w < 2 || h < 2) return;
    this.put(x, y, "╭", style);
    this.put(x + w - 1, y, "╮", style);
    this.put(x, y + h - 1, "╰", style);
    this.put(x + w - 1, y + h - 1, "╯", style);
    this.hline(x + 1, x + w - 2, y, "─", style);
    this.hline(x + 1, x + w - 2, y + h - 1, "─", style);
    this.vline(x, y + 1, y + h - 2, "│", style);
    this.vline(x + w - 1, y + 1, y + h - 2, "│", style);
    if (title) this.text(x + 2, y, ` ${title.text} `, title.style ?? style, w - 4);
  }

  /** The rows as terminal lines, styled when `color`, trailing blanks trimmed. */
  lines(color: boolean): string[] {
    return this.rows.map((row) => {
      let line = "";
      let current: Style | undefined;
      let open = false;
      for (const cell of row) {
        if (color && cell.style !== current) {
          if (open) line += RESET;
          const code = sgr(cell.style);
          line += code;
          open = code !== "";
          current = cell.style;
        }
        line += cell.ch;
      }
      if (open) line += RESET;
      return color ? line.replace(TRAILING_BLANKS, "$1") : line.trimEnd();
    });
  }
}
