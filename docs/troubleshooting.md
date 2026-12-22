# Troubleshooting

Start with:

```bash
npm run doctor
```

It checks Node, git, gh, the data directory, the Antigravity CLI, its sign-in, every model alias with its roles and
effort levels, and the Orchestrator — the same way the MCP server sees them.

## The server does not show up in Claude Code

- `claude mcp list` — is `relay-bridge` there and connected? If not, register it (see
  [claude-code-setup.md](claude-code-setup.md)). A relative path or a missing `dist/` (forgot `npm run build`) are
  the usual causes.
- `claude mcp get relay-bridge` shows the command; run it yourself (`node …/dist/index.js`): it should print
  `relay-bridge … ready` on stderr and wait for input. Errors there are startup errors (for example an invalid
  `RELAY_BRIDGE_*` variable).

## `NOT_AUTHENTICATED` / `PROVIDER_UNAVAILABLE`

- The CLI is not signed in: run `agy` once in a terminal and complete the Google sign-in. Headless runs use the saved
  credentials from the system keychain and cannot sign in themselves.
- `agy` is not on the `PATH` the server gets from Claude Code: set `RELAY_BRIDGE_AGY_PATH` to its absolute path
  (`which agy`).

## `MODEL_UNAVAILABLE` / `EFFORT_UNSUPPORTED` / `INVALID_INPUT` / `QUOTA_EXHAUSTED`

- `list_available_models` (or `agy models`) shows what the account has. The models and the Orchestrator need a plan
  that includes them (Google AI Pro or Ultra at the time of writing; Pro trials may not include every model). A single
  model that is missing from the account (for example, only `hydrogen` is available) falls back to another Gemini single
  model, with a warning on the task. Orchestrator roles never fall back: a missing planner or executor, or an account
  without the Orchestrator, is `MODEL_UNAVAILABLE`; run a single model with `executor: "none"` instead.
- `INVALID_INPUT` for a model choice means a role the alias cannot play: `opus` only plans (give it an executor),
  `helium` and `hydrogen` cannot plan (use them alone or as the executor), `carbon` cannot execute.
- `MODEL_UNAVAILABLE` also comes from revising a retired `argon` task without naming a new model.
- `QUOTA_EXHAUSTED` from `list_available_models` means the Antigravity CLI hit a quota or rate limit while listing
  models. Tasks do not fail on quota: they wait (see Quota below). Older task records may still carry
  `error_code: "QUOTA_EXHAUSTED"`.
- Effort levels differ per model: Carbon, Opus and Sonnet have no `xhigh` on current accounts. `effort` is checked
  against the planner (or single model), `executor_effort` against the executor; the error lists the supported levels.
- `argon` is retired. `delegate_task` rejects it; revising a task that ran on Argon fails with `MODEL_UNAVAILABLE`
  until you pass `model` (usually `carbon`, which took over Argon's role).
- After a plan change, `list_available_models` with `refresh: true` re-reads the account.

## A task failed

`get_agent_result` (with `log_tail: 30` for the last events) shows:

- `outcome.error` — the CLI's own error, e.g. quota exhausted or a model error;
- `permission_denials` — commands the policy blocked. The agent is told not to work around them; if it needed one
  legitimately (say a build tool that needs the network), add an allow rule with `RELAY_BRIDGE_EXTRA_ALLOW` and run
  the task again;
- `report.blocker` / `report.needed_to_continue` — what the agent says it needs.

The full record is `~/.relay-bridge/tasks/<task-id>/` (`task.json`, `events.ndjson`, `stderr.log`, `brief.md`).

## A task is stuck in `running`

- `check_agent_status` → `progress.last_activity_at` shows when it last did something; agents can be quiet while a
  long command runs.
- The CLI's `--print-timeout` and Relay Bridge's watchdog end it at `timeout_minutes`. `cancel_agent_task` stops it
  now (interrupt, then termination of the whole process group).
- If the Relay Bridge process that supervised it ended, any other instance adopts it within a few seconds; if no
  Claude Code session is running, the next one picks it up.

## Commits fail inside the agent

In a worktree, `git commit` writes the repository's shared `.git` directory, which is outside the sandbox. The policy
lets git run outside the sandbox and the brief tells the agent to retry with BypassSandbox; the CLI's first sandboxed
attempt failing with "Operation not permitted" is expected. Global git configuration files are mounted read-only so
your identity and includes apply. A commit signing setup that needs an agent socket or a hardware key may still fail:
set `commit: false` and commit yourself.

## `BRANCH_EXISTS` / `DIRTY_WORKING_TREE` / `WORKTREE_NOT_CLEAN`

- Pick another `branch`, or continue the earlier work with `request_task_revision`.
- `in_place` needs a clean tree: commit or stash, or use the default worktree isolation.
- `cleanup_task_worktree` keeps worktrees with uncommitted changes on purpose. Look at them (`git -C <worktree>
status`), keep what you need, then clean up.

## Quota

Each run uses your Antigravity plan's quota, per pool (Gemini, and Claude and GPT), with a weekly and a five-hour limit
(`agy -p /usage` shows them). When a task's pool is empty, the task waits as `queued` and `check_agent_status` shows
`waiting_for` with the pool and the expected refill. It is checked again every `RELAY_BRIDGE_QUOTA_RECHECK_MS`
(default one minute) and starts as soon as the pool has quota — also before the announced refill, for example after
you switch the Antigravity account by hand. A run that hit the limit mid-turn keeps its work and continues the same
conversation. `cancel_agent_task` drops a waiting task. To make quota last, lower `RELAY_BRIDGE_MAX_CONCURRENCY` and
keep the default Orchestrator pair for most work; `relay-bridge stats` shows what each task used of a weekly limit.
