#!/usr/bin/env node
import { loadConfig } from "../config.js";
import { AntigravityProvider } from "../providers/antigravity/provider.js";
import { TaskStore } from "../tasks/store.js";
import { useColor } from "../tui/ansi.js";
import { RelayBridgeApp } from "../tui/app.js";
import { flowModel, renderFlow } from "../tui/flow.js";
import { VERSION } from "../version.js";
import { DEFAULT_LEAD_NAME, HELP, parseCommand } from "./relay-bridge-command.js";
import { runStats } from "./stats-command.js";

async function main(): Promise<number> {
  const command = parseCommand(process.argv.slice(2));
  const interactive = process.stdout.isTTY === true && process.stdin.isTTY === true;
  if (command.kind === "help") {
    process.stdout.write(HELP);
    return 0;
  }
  if (command.kind === "version") {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }
  if (command.kind === "error") {
    process.stderr.write(`${command.message}\n\n${HELP}`);
    return 2;
  }
  if (command.kind === "stats") return runStats(command.args);
  const config = loadConfig(process.env);
  const store = new TaskStore(config.tasksDir);
  const provider = new AntigravityProvider(config);
  const lead = process.env.RELAY_BRIDGE_LEAD_NAME?.trim() || DEFAULT_LEAD_NAME;
  if (command.kind === "flow-once") {
    const model = flowModel(await store.list(), {
      now: Date.now(),
      quota: await provider.readQuota(),
      version: VERSION,
      lead,
    });
    const width = process.stdout.columns || 120;
    process.stdout.write(`${renderFlow(model, width, 0).lines(useColor(process.stdout)).join("\n")}\n`);
    return 0;
  }
  if (!interactive) return runStats([]);
  await new RelayBridgeApp({
    store,
    readQuota: () => provider.readQuota(),
    version: VERSION,
    lead,
    color: useColor(process.stdout),
    start: command.start,
  }).run();
  return 0;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  },
);
