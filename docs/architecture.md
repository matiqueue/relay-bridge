# Architecture

Relay Bridge is a small TypeScript program: an MCP server over stdio, a task manager, and one provider adapter. No
database, no daemon, no network service — state is a directory of JSON files, and the agents are ordinary child
processes that write their event streams to files.

```
src/
├── index.ts                  entry point: stdio transport, shutdown (agents keep running)
├── app.ts                    wiring: config, store, provider registry, task manager
├── server.ts                 the MCP tools: Zod input schemas, descriptions, JSON results
├── config.ts                 environment configuration
├── errors.ts                 RelayError codes the orchestrator can act on
├── cli/
│   ├── relay-bridge.ts       the relay-bridge command: the terminal UI, stats, flow --once
│   ├── stats-command.ts      relay-bridge stats (no UI, --json)
│   └── doctor.ts             npm run doctor
├── tui/                      the terminal UI: read-only views of the task records
│   ├── app.ts                menu, live flow, statistics; keys and refresh timers
│   ├── flow.ts               the flow model and its animated drawing (lead → bridge → agents)
│   ├── views.ts              the menu and the statistics view
│   ├── canvas.ts             a grid of styled characters the views draw on
│   ├── screen.ts             alternate screen, raw keys, restoring the terminal
│   └── ansi.ts               256-color palette, NO_COLOR / FORCE_COLOR
├── tasks/
│   ├── manager.ts            lifecycle: validate, isolate, queue, run, supervise, finalize, revise, cancel
│   ├── store.ts              task directories, atomic writes, the supervision lock
│   ├── verify.ts             git facts after a run; read-only after-check
│   ├── choice.ts             a task's model choice: defaults and the roles each alias may play
│   ├── cost.ts               a task's own usage and its share of the quota pool
│   ├── views.ts              what the tools return
│   └── types.ts              the task record
├── providers/
│   ├── types.ts              the provider contract
│   ├── registry.ts           providers by id
│   └── antigravity/
│       ├── provider.ts       agy: discovery, effort probe, starting a detached run
│       ├── catalog.ts        which model family each alias means (vendor, family, fallbacks)
│       ├── models.ts         `agy models` → the catalog's aliases (one generic matcher, no hardcoded ids)
│       ├── events.ts         stream-json → normalised events (per-step usage); log compaction
│       ├── quota.ts          `agy usage --json` / `/usage` → quota pools mapped to the aliases
│       └── policy.ts         the per-run permission policy (allow/deny rules, sandbox settings)
├── prompt/
│   ├── brief.ts              the brief every agent receives
│   └── report.ts             the report schema (enforced with --json-schema) and its parser
├── git/git.ts                the git operations Relay Bridge runs itself
├── security/paths.ts         path and branch validation
├── security/redact.ts        secret redaction
└── util/process.ts           running programs without a shell, process groups
```

## The provider contract

`src/providers/types.ts` defines what a provider is:

```ts
interface AgentProvider {
  readonly id: string;
  describe(options?): Promise<ProviderDescription>; // models behind the aliases, with efforts; the Orchestrator
  resolveRun(choice): Promise<ResolvedRun>; // a single model, or the Orchestrator's planner + executor
  readQuota(): Promise<QuotaSnapshot | undefined>; // the account's quota pools, no model call
  start(spec: RunSpec): Promise<RunHandle>; // a detached process writing events to spec.eventsPath
  parseEventLine(line): ProviderEvent | undefined; // init / step / result
  readonly processMarker: string;
}
```

Everything around it — validation, worktrees, the brief, persistence, supervision, timeouts, verification, the tools —
is provider-neutral. Adding an executor (for example GitHub Copilot's CLI, once it can run a task headlessly and report
events) means one more directory under `providers/`, one `register()` call in `app.ts`, and widening the `provider` enum
of `delegate_task`. The aliases (`helium`, `hydrogen`, `neon`, `carbon`, `opus`, `sonnet`, in `MODEL_ALIASES` in
`src/providers/types.ts`) are Antigravity's today; another provider would bring its own and the alias enum would follow.
What an alias means on Antigravity lives in `catalog.ts` as data: the vendor and family to look for in `agy models`
("Gemini 4 Neon (High)"; labels that put the version after the family, such as "Claude Opus 5.5 (High)", and families
without a version, such as "Gemini Helium (High)", match too) and the aliases to fall back to when the account lacks it,
always of the same vendor. Retired aliases (`argon`) are listed in `RETIRED_MODEL_ALIASES`: old task records keep them,
a revision of such a task must name its model, and the successor is only suggested in the error.

## Models and roles

A task names `model` (the planner, or a model that runs alone), `executor` (or `none`) and an effort for each.
`tasks/choice.ts` fills in the defaults — the Orchestrator with planner `neon` and executor `helium` — and refuses
roles an alias cannot play (the tuples `SINGLE_ALIASES`, `PLANNER_ALIASES`, `EXECUTOR_ALIASES` in `providers/types.ts`),
before the provider is asked. `resolveRun` then finds the account's variants: a single model may fall back to another
single model of the same vendor; Orchestrator roles never fall back.

An Orchestrator run starts the variant named after its planner ("Orchestrator (Carbon)"), or "Orchestrator (Neon)" for
a planner without one (Opus, as the CLI does itself), and names both roles in the run's settings, the way the CLI saves
its own `/model` choice (captured from CLI 1.5.20; the shape is not documented):

```json
{ "orchestrator": { "planner": "Claude Opus 5.5 (High)", "executor": "Gemini 4 Neon (Medium)" } }
```

The values are `agy models` labels, which carry the effort; `--effort` does not apply to the Orchestrator. Claude
models only ever run in these roles: there they draw on the Gemini quota (the pool that lists "Orchestrator (…)"),
while standalone they would draw on the very small "Claude and GPT models" pool. The task record keeps the planner in
`model`/`effort` and the variant and executor in `orchestrator`.

## A task's life

```
delegate_task ─▶ validate paths, branch, model+effort ─▶ worktree / scratch dir ─▶ task.json (queued)
                                                                                     │
                       schedule(): free slot (counted across every instance) ───────┘
                                                                                     ▼
            agy -p <brief> --model <variant> --output-format stream-json --json-schema <schema>
                --print-timeout <n>m --settings <policy> --sandbox --disable-slash-commands --mode accept-edits
                [--conversation <id>]          stdout → events.ndjson, stderr → stderr.log, own process group
                                                                                     │
       supervisor tick (every RELAY_BRIDGE_POLL_MS): read new events → progress ◀────┘
                                                                                     │ exit / result event
                                                                                     ▼
           finalize: status from the result (SUCCESS, interrupted, print_timeout, WAITING…), parse the report,
           verify git (or the read-only after-check), compact + redact the logs, write everything at once
```

If the run "succeeds" without a report — the turn ended at a command headless mode had to deny, or the agent stopped
short (for example after waiting for a background command) — the task goes back to the queue and resumes its own
conversation with a short continuation prompt instead of finishing (`missingReport`, at most twice).

`decideStatus` maps the CLI's outcome: `SUCCESS` → `completed`; `finished_reason: print_timeout` (exit 3) or the
watchdog → `timed_out`; `interrupted` or a requested stop → `cancelled`; `WAITING` → `awaiting_input`; anything else
→ `failed` with the CLI's error.

## Several instances, restarts

Claude Code starts one Relay Bridge process per session; all of them share `~/.relay-bridge/tasks`. Each task is
supervised by exactly one live process — the holder of its `owner.lock` (created with `O_EXCL`, considered stale when
the PID in it is gone). Every instance's supervisor scans for tasks whose holder is gone and adopts them:

- the agent is still running (its PID is alive _and_ its command line contains the task's own schema path, so a
  reused PID is not mistaken for it) → the new supervisor keeps reading its event log;
- the agent has exited → the task is finalized from the files.

Agents are started detached, with their output going to files rather than pipes, so they survive the end of the
session that started them. A queued task is started by the instance that holds its lock; the concurrency limit counts
running tasks in the shared store.

## What a task cost

Two measurements, both written in the single finalize write:

- **Tokens.** Every finished model step in the stream carries its own usage; the task adds them up over its runs
  (`progress.usage`, `outcome.usage`, with `cacheReadTokens`). The CLI's result is not used for that: for a resumed
  conversation it reports the conversation's running total (confirmed with CLI 1.5.19), which is kept as
  `outcome.conversationUsage` when it differs. Records written before 0.3 kept that running total; `relay-bridge stats`
  subtracts the parent's total from such a revision.
- **Quota.** `readQuota()` asks `agy usage --json` (CLI 1.5.22+, falling back to `agy -p /usage --output-format json`),
  which answers locally without a model call, and maps each pool to the aliases whose families its description lists.
  The task's pool is read before its first run and after its last (`quota.atStart`, `quota.atFinish`), with the number of
  other tasks of that pool that ran in between (`overlappingTasks`). Both the 5-hour and weekly window differences are
  reported when no other task overlapped; when the window reset in between, nothing is claimed.

## Waiting for quota and resuming

Before a queued task starts, the scheduler reads its pool (`readQuota`, reused for `RELAY_BRIDGE_QUOTA_RECHECK_MS`) and
keeps the task queued while a window of that pool is at zero, with `waiting` saying why (`tasks/waiting.ts`). A fresh
reading decides, never the announced reset alone, so quota that comes back early is used at once. A run that stops on
a quota error is not finalized: it goes back to the queue with `waiting` set, and resumes its own conversation with a
short prompt once the pool has quota (`tasks/resume.ts`, reason `quota`, which does not count against the
continuation limit). A wait spends no run time, because the timeout counts from each run's start.

## Revisions

`request_task_revision` creates a new task that points at its parent (`revision_of`): the same branch and worktree
(recreated from the branch if you removed it), `--conversation <parent's conversation id>` so Gemini continues with
its own context (documented in the CLI's headless mode), and a brief with the requested changes and the facts
verified after the previous run. If the CLI cannot resume the conversation, the run is restarted once in a new
conversation with the previous report in its brief, and a warning says so.

## Why these choices

- **Headless `agy -p`, not ACP.** The CLI's documented headless mode gives everything needed — a conversation id,
  NDJSON progress, structured output, timeouts, resumption — with one process per run. ACP (`agy acp`) is an editor
  protocol with permission prompts and sessions that would make Relay Bridge an editor.
- **`accept-edits` + sandbox + explicit rules, not `auto`.** `auto` mode is not available on every account (the CLI
  falls back to `default`), and its automatic command review is a judgment call. An explicit policy behaves the same
  everywhere and can be read in `agent-settings.json`.
- **Files, not a database.** A few hundred small JSON files are fast to list, easy to inspect and need no migration.
- **Verification over trust.** The report is the agent's account; git is the source of truth for what it did.
