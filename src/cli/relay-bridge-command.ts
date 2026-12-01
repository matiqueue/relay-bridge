/** The command line of `relay-bridge`, apart from the entry point so it can be tested without running it. */
export const HELP = `Usage: relay-bridge [command]

  (no command)        the interactive UI: a menu with the live flow and the statistics
  flow                the live flow of the lead, Relay Bridge and every agent at work
  flow --once         print one frame of the flow and exit (also when not in a terminal)
  stats [options]     usage statistics; "relay-bridge stats --help" lists the options
  --version           the version
  --help              this help

Outside a terminal, "relay-bridge" prints the statistics summary instead of opening the UI.
The MCP server itself runs as "node dist/index.js" (or the relay-bridge-server command).
RELAY_BRIDGE_LEAD_NAME names the lead in the flow (default "Claude Opus 5.5").
`;

/** The lead the flow shows when RELAY_BRIDGE_LEAD_NAME does not name another. */
export const DEFAULT_LEAD_NAME = "Claude Opus 5.5";

/** What the command line asks for; exported for tests. */
export function parseCommand(
  argv: readonly string[],
):
  | { readonly kind: "ui"; readonly start: "menu" | "flow" | "stats" }
  | { readonly kind: "stats"; readonly args: readonly string[] }
  | { readonly kind: "flow-once" }
  | { readonly kind: "help" }
  | { readonly kind: "version" }
  | { readonly kind: "error"; readonly message: string } {
  const [command, ...rest] = argv;
  if (command === undefined) return { kind: "ui", start: "menu" };
  if (command === "--help" || command === "-h" || command === "help") return { kind: "help" };
  if (command === "--version" || command === "-v") return { kind: "version" };
  if (command === "stats") return { kind: "stats", args: rest };
  if (command === "flow") return rest.includes("--once") ? { kind: "flow-once" } : { kind: "ui", start: "flow" };
  return { kind: "error", message: `Unknown command "${command}".` };
}
