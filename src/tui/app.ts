import type { QuotaSnapshot } from "../providers/types.js";
import { computeStats, formatStatsTable, STATS_VIEWS, type StatsView, type TimeWindow } from "../tasks/stats.js";
import type { TaskStore } from "../tasks/store.js";
import type { TaskRecord } from "../tasks/types.js";
import { paint, PALETTE } from "./ansi.js";
import { flowModel, renderFlow } from "./flow.js";
import { Screen, type Key } from "./screen.js";
import { MENU, renderMenu, renderStats, windowForKey, type MenuChoice, type MenuSummary } from "./views.js";

export interface AppOptions {
  readonly store: TaskStore;
  /** Reads the quota pools (no model call); undefined when the provider cannot. */
  readonly readQuota: () => Promise<QuotaSnapshot | undefined>;
  readonly version: string;
  readonly lead: string;
  readonly color: boolean;
  readonly start?: MenuChoice | "menu";
}

const FRAME_MS = 120;
const DATA_MS = 1000;
const QUOTA_MS = 60_000;
const STAT_TABS: readonly StatsView[] = STATS_VIEWS.filter((v) => v !== "full");

/**
 * The interactive `relay-bridge`: a menu, the live flow and the statistics. It only reads: task records from the
 * store (about once a second) and the quota pools (once a minute); it never changes a task.
 */
export class RelayBridgeApp {
  private readonly screen = new Screen();
  private page: MenuChoice | "menu";
  private menuIndex = 0;
  private statsView: StatsView = "summary";
  private statsWindow: TimeWindow = { kind: "all", label: "all time" };
  private scroll = 0;
  private frame = 0;
  private records: TaskRecord[] = [];
  private quota: QuotaSnapshot | undefined;
  private refreshedAt = new Date();
  private readonly timers: NodeJS.Timeout[] = [];
  private done: (() => void) | undefined;

  constructor(private readonly options: AppOptions) {
    this.page = options.start ?? "menu";
  }

  async run(): Promise<void> {
    await this.refresh();
    void this.refreshQuota();
    this.screen.start(
      (key) => this.onKey(key),
      () => this.render(),
    );
    this.timers.push(
      setInterval(() => {
        this.frame++;
        if (this.page !== "stats") this.render();
      }, FRAME_MS),
      setInterval(() => void this.refresh().then(() => this.page === "stats" && this.render()), DATA_MS),
      setInterval(() => void this.refreshQuota(), QUOTA_MS),
    );
    this.render();
    await new Promise<void>((resolve) => (this.done = resolve));
  }

  private quit(): void {
    for (const timer of this.timers) clearInterval(timer);
    this.screen.stop();
    this.done?.();
  }

  private async refresh(): Promise<void> {
    this.records = await this.options.store.list().catch(() => this.records);
    this.refreshedAt = new Date();
  }

  private async refreshQuota(): Promise<void> {
    this.quota = (await this.options.readQuota().catch(() => undefined)) ?? this.quota;
  }

  private onKey(key: Key): void {
    if (key.ctrl && key.name === "c") return this.quit();
    if (this.page === "menu") {
      if (key.name === "q" || key.name === "escape") return this.quit();
      if (key.name === "up" || key.name === "left" || key.name === "k") {
        this.menuIndex = (this.menuIndex + MENU.length - 1) % MENU.length;
      }
      if (key.name === "down" || key.name === "right" || key.name === "j") {
        this.menuIndex = (this.menuIndex + 1) % MENU.length;
      }
      const jump = Number(key.sequence);
      if (jump >= 1 && jump <= MENU.length) this.menuIndex = jump - 1;
      if (key.name === "return" || (jump >= 1 && jump <= MENU.length)) this.page = MENU[this.menuIndex]!.id;
      return this.render();
    }
    if (key.name === "q" || key.name === "escape" || key.name === "backspace") {
      this.page = "menu";
      return this.render();
    }
    if (this.page === "flow" && key.name === "s") {
      this.page = "stats";
      return this.render();
    }
    if (this.page === "stats") {
      if (key.name === "f") {
        this.page = "flow";
        return this.render();
      }
      const tab = STAT_TABS.indexOf(this.statsView);
      if (key.name === "right" || key.name === "tab") this.statsView = STAT_TABS[(tab + 1) % STAT_TABS.length]!;
      if (key.name === "left") this.statsView = STAT_TABS[(tab + STAT_TABS.length - 1) % STAT_TABS.length]!;
      if (key.name === "down") this.scroll++;
      if (key.name === "up") this.scroll = Math.max(0, this.scroll - 1);
      const window = key.name ? windowForKey(key.name) : undefined;
      if (window) this.statsWindow = window;
      if (key.name === "right" || key.name === "left" || window) this.scroll = 0;
      this.render();
    }
  }

  private menuSummary(): MenuSummary {
    const geminiPool = this.quota?.pools.find((p) => /gemini/i.test(p.name)) ?? this.quota?.pools[0];
    const fiveHour = geminiPool?.windows.find((w) => w.window === "5h" && !w.disabled);
    const weekly = geminiPool?.windows.find((w) => w.window === "weekly" && !w.disabled);
    return {
      running: this.records.filter((r) => r.status === "running").length,
      queued: this.records.filter((r) => r.status === "queued").length,
      totalTasks: this.records.length,
      fiveHourPct: fiveHour?.remainingFraction !== undefined ? Math.round(fiveHour.remainingFraction * 100) : undefined,
      weeklyPct: weekly?.remainingFraction !== undefined ? Math.round(weekly.remainingFraction * 100) : undefined,
    };
  }

  private render(): void {
    const { columns: width, rows: height } = this.screen;
    const color = this.options.color;
    let lines: string[];
    if (this.page === "menu") {
      lines = renderMenu(this.menuIndex, width, this.options.version, this.frame, this.menuSummary()).lines(color);
    } else if (this.page === "flow") {
      const model = flowModel(this.records, {
        now: Date.now(),
        quota: this.quota,
        version: this.options.version,
        lead: this.options.lead,
      });
      const title = paint(" ⇄ Live flow ", { fg: PALETTE.text, bold: true }, color);
      lines = [title, ...renderFlow(model, width, this.frame, height - 2).lines(color)];
    } else {
      const stats = computeStats(this.records, { window: this.statsWindow });
      const table = formatStatsTable(stats, this.options.version, this.statsView, 200).trimEnd().split("\n");
      lines = renderStats(table, this.statsView, this.statsWindow, width, height, this.scroll, color);
    }
    const footer =
      this.page === "menu"
        ? ""
        : this.page === "flow"
          ? `q menu · s stats · updated ${this.refreshedAt.toLocaleTimeString()} · ${this.records.filter((r) => r.status === "running").length} running`
          : "q menu · f flow · ←/→ view · t today · w 7 days · a all time · ↑/↓ scroll";
    const body = lines.slice(0, Math.max(1, height - 1));
    while (body.length < height - 1) body.push("");
    this.screen.draw([...body, paint(footer, { fg: PALETTE.faint }, color)]);
  }
}
