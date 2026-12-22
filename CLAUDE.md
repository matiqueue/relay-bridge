# CLAUDE.md

Guidance for Claude Code (and other coding agents) working **on this repository**. For using Relay Bridge from
another project, read the README instead.

## Working on this repository (always)

Every change follows [CONTRIBUTING.md](CONTRIBUTING.md):

1. **Issue first**, written like the matching form in `.github/ISSUE_TEMPLATE/` (the body uses the form's
   `### <field label>` sections so `issue-automation.yml` can read it), with `type:`, `area:` and `prio:` labels.
2. **Branch** `flow/<type>/<nnn>-<description>` from an up-to-date `dev`, created with
   `gh issue develop <nnn> --base dev --name <branch>`. Never `claude/*` or other names outside the convention.
3. **Commits**: Conventional Commits (commitlint, header ≤ 72), small and logical; the husky hooks run lint-staged
   and the type check. Never `--no-verify` to get around a real failure.
4. **Pull request** to `dev` with the template, `Closes #<nnn>`, after `npm run check` passes on a clean tree (and
   `npm run test:integration` when the provider, the task runner or the agent policy changed). Merge commits, not
   squash. Never merge your own pull request unless the owner asks for it.
5. **Release**: a `dev -> prod` pull request; Release Please does the rest.

Never commit secrets, `.env` files, local paths of other projects or personal data (`.local/` is ignored for notes).

## Commands

```bash
npm install
npm run check              # format:check, typecheck (TypeScript 7), lint (typed ESLint), unit tests, build
npm run test               # unit tests only (Vitest); a stand-in CLI (test/fixtures/fake-agy.mjs) and real git repos
npm run test:integration   # real Antigravity CLI runs: needs a signed-in account, uses quota, takes minutes
npm run build              # dist/
npm run doctor             # checks agy, the account, Helium/Hydrogen/Neon/Carbon and the data directory
npm run ui                 # the relay-bridge terminal UI: live flow of the agents and statistics (dist/cli/relay-bridge.js)
npm run stats              # relay-bridge stats: local usage breakdown from ~/.relay-bridge/tasks (zero LLM tokens)
npm run skill:install      # links skills/relay-bridge into ~/.claude/skills (test/skill.test.ts keeps it in sync)
```

## Architecture (short)

`docs/architecture.md` has the full picture. The rules that matter when changing code:

- **stdout is the MCP protocol.** Never write to it from the server; diagnostics go through `src/logger.ts` (stderr).
- **No shell, ever.** Programs start through `runCommand`/`spawn` with argument arrays (`src/util/process.ts`).
- **Roles, not just models.** A task runs Antigravity's Orchestrator by default (planner `neon` + executor
  `helium`); `model` is the planner or a single model, `executor` the executor or `none`. The roles each alias may
  play are the tuples in `src/providers/types.ts` (`SINGLE_ALIASES`, `PLANNER_ALIASES`, `EXECUTOR_ALIASES`). Claude
  (`opus`, `sonnet`) only ever plays Orchestrator roles: never add a standalone Claude run or a fallback to Claude.
  The roles reach the CLI as `{"orchestrator": {"planner": <label>, "executor": <label>}}` in the run's settings.
- **No hardcoded model ids.** Every alias is resolved from `agy models` (`src/providers/antigravity/models.ts`). The families are declared once, as data, in
  `src/providers/antigravity/catalog.ts`: a new family is a catalog entry, never a new regular expression. Families
  may carry a version or not (`gemini-4-neon-high`, `gemini-helium-high`). When every family is available on the
  account, each alias uses its own family strictly; if a requested alias is missing from
  `agy models` (e.g. only `hydrogen` is available), `resolveModel` falls back to an available alias of the same vendor
  and logs a warning on the task. `argon` is retired: never re-add it, and never map an old
  record's alias to another model silently (`RETIRED_MODEL_ALIASES` only names the successor in errors).
- **Policy regexes use the CLI's word syntax** (`src/providers/antigravity/command-rules.ts`): the pattern is split on
  spaces, each part is an anchored RE2 expression for one word (no lookahead, no backreferences), the parts match a
  prefix of the command's words, and backslash escapes do not work (`\s`, `\b` make a rule that never matches). Build
  rules with `wordsRule`/`wordAnywhereAfter`, start them with the literal command, and extend `test/policy.test.ts`
  (it emulates the CLI's matching) with real command lines for every rule you add.
- **A finished record is written once**, with status, report and verification together (`finalize` in
  `src/tasks/manager.ts`): readers that see a finished status must see everything.
- Provider-specific code stays under `src/providers/<id>/`; the task manager and the tools are provider-neutral.
- **The skill is part of the contract.** A change to a tool's name, parameters or results updates
  `skills/relay-bridge/` in the same pull request; `test/skill.test.ts` fails on names the server does not have.
