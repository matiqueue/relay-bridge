import { emitKeypressEvents } from "node:readline";

export interface Key {
  readonly name: string | undefined;
  readonly sequence: string | undefined;
  readonly ctrl: boolean;
}

/**
 * The terminal while the UI runs: the alternate screen (so the user's scrollback is untouched), no cursor, raw keys.
 * `stop` restores everything, and it also runs on Ctrl+C, SIGTERM and uncaught errors, so a crash never leaves the
 * terminal broken.
 */
export class Screen {
  private active = false;
  private readonly restore = () => this.stop();

  constructor(
    private readonly output: NodeJS.WriteStream = process.stdout,
    private readonly input: NodeJS.ReadStream = process.stdin,
  ) {}

  get columns(): number {
    return this.output.columns || 100;
  }

  get rows(): number {
    return this.output.rows || 40;
  }

  start(onKey: (key: Key) => void, onResize: () => void): void {
    if (this.active) return;
    this.active = true;
    emitKeypressEvents(this.input);
    if (this.input.isTTY) this.input.setRawMode(true);
    this.input.resume();
    this.input.on("keypress", (_: string, key: { name?: string; sequence?: string; ctrl?: boolean } | undefined) =>
      onKey({ name: key?.name, sequence: key?.sequence ?? _, ctrl: key?.ctrl === true }),
    );
    this.output.on("resize", onResize);
    process.once("SIGTERM", this.restore);
    process.once("exit", this.restore);
    process.once("uncaughtException", (error) => {
      this.stop();
      process.stderr.write(`${error.stack ?? String(error)}\n`);
      process.exit(1);
    });
    this.output.write("\x1b[?1049h\x1b[?25l\x1b[H\x1b[2J");
  }

  /** Replaces the screen's content with these lines, without flicker. */
  draw(lines: readonly string[]): void {
    if (!this.active) return;
    const shown = lines.slice(0, this.rows);
    this.output.write(`\x1b[H${shown.map((line) => `${line}\x1b[K`).join("\r\n")}\x1b[J`);
  }

  stop(): void {
    if (!this.active) return;
    this.active = false;
    this.output.write("\x1b[0m\x1b[?25h\x1b[?1049l");
    if (this.input.isTTY) this.input.setRawMode(false);
    this.input.pause();
    this.input.removeAllListeners("keypress");
    this.output.removeAllListeners("resize");
  }
}
