# Changelog

## [0.3.3](https://github.com/matiqueue/relay-bridge/compare/relay-bridge-v0.3.2...relay-bridge-v0.3.3) (2026-12-22)


### Features

* **providers:** add helium and make it the default executor ([d4a3704](https://github.com/matiqueue/relay-bridge/commit/d4a3704aad918a504febcf68bd5e0fd6d2dfa6a5)), closes [#52](https://github.com/matiqueue/relay-bridge/issues/52)


### Bug Fixes

* **providers:** match quota pools to families listed without a version ([59472f1](https://github.com/matiqueue/relay-bridge/commit/59472f1430be0f77be30e232d4a212ac983a024d)), closes [#52](https://github.com/matiqueue/relay-bridge/issues/52)

## [0.3.2](https://github.com/matiqueue/relay-bridge/compare/relay-bridge-v0.3.1...relay-bridge-v0.3.2) (2026-12-06)


### Features

* **providers:** adapt quota reading and resets for agy 1.5.25 ([9370ba9](https://github.com/matiqueue/relay-bridge/commit/9370ba9b521d6450f4074c03e622bacf451f7de3))
* **tui:** show 5h quota in live flow and polish start menu ([46c1b92](https://github.com/matiqueue/relay-bridge/commit/46c1b9294fe3ab7c957539dae5dcfaf91884fb7a))

## [0.3.1](https://github.com/matiqueue/relay-bridge/compare/relay-bridge-v0.3.0...relay-bridge-v0.3.1) (2026-12-01)


### Features

* **tui:** animate the live flow around a centered lead ([f8c81ee](https://github.com/matiqueue/relay-bridge/commit/f8c81ee62eb5f65a6bbe11c90a0fc5f2a70f2c9e)), closes [#42](https://github.com/matiqueue/relay-bridge/issues/42)

## [0.3.0](https://github.com/matiqueue/relay-bridge/compare/relay-bridge-v0.2.1...relay-bridge-v0.3.0) (2026-12-01)


### ⚠ BREAKING CHANGES

* **cli:** the relay-stats command is removed; use relay-bridge stats with the same options. The relay-bridge bin now opens the UI; the MCP server's bin is relay-bridge-server (node dist/index.js is unchanged). Released together with this: delegate_task runs the Orchestrator by default (planner neon, executor hydrogen); pass executor "none" to run one model alone, as before.

### Features

* **cli:** replace relay-stats with the relay-bridge terminal UI ([f2d0564](https://github.com/matiqueue/relay-bridge/commit/f2d0564a772635ae69121c22eb37045fbf5a6420))
* **policy:** let agents read registries and edit their own PR ([93275c6](https://github.com/matiqueue/relay-bridge/commit/93275c6765551c74658d1ecb49bf6b2db5ba9140))
* **prompt:** say which command lines can leave the sandbox ([7e0128e](https://github.com/matiqueue/relay-bridge/commit/7e0128e2b7a295927cee80f34dc3e508a78c6d65))
* **providers:** read quota pools and per-step usage from the CLI ([e74b3d6](https://github.com/matiqueue/relay-bridge/commit/e74b3d6f9bb739e6617cac5a05d94fcdfab9d30b))
* run tasks through the Orchestrator's planner and executor ([5da85f6](https://github.com/matiqueue/relay-bridge/commit/5da85f68c6adf45940403d47eab61cddf4eb7028))
* **stats:** count Orchestrator tasks by planner and executor ([371dcca](https://github.com/matiqueue/relay-bridge/commit/371dcca7f2bff0653a5e0e8a81a1ace92306c700))
* **stats:** show quota share, cached input and own revision usage ([75f63c7](https://github.com/matiqueue/relay-bridge/commit/75f63c7d03f6b1178f31920570e901712b200e5d))
* **tasks:** record a task's own usage and its quota share ([5622262](https://github.com/matiqueue/relay-bridge/commit/5622262cd81c79296becfe9a53b7f81f2fd8f9bd))
* **tasks:** wait for quota instead of failing, then resume ([35d0481](https://github.com/matiqueue/relay-bridge/commit/35d0481306d27401753de249052ed6e63e44094d))


### Security

* **policy:** write the regex deny rules in the word syntax the Antigravity CLI evaluates; until now they never matched, so pushes to integration branches, force flags after the branch name and file writes in read-only tasks are enforced only from this release ([98e38c6](https://github.com/matiqueue/relay-bridge/commit/98e38c6))

### Bug Fixes

* **providers:** count only the CLI's permission check as a denial ([ce389fd](https://github.com/matiqueue/relay-bridge/commit/ce389fdd3fbdc5f55efa3eb9befbd9d58bae25bc))

## [0.2.1](https://github.com/matiqueue/relay-bridge/compare/relay-bridge-v0.2.0...relay-bridge-v0.2.1) (2026-11-25)


### Features

* **providers:** handle quota exhaustion and missing-alias fallback ([3027324](https://github.com/matiqueue/relay-bridge/commit/3027324692e84750a3d3ef3d06490ff1f1f3e7a8))
* **tasks:** add relay-stats CLI for local usage breakdown ([5f56c72](https://github.com/matiqueue/relay-bridge/commit/5f56c722783f246067e460dd62f64f51136daf80))
* **tasks:** expand relay-stats views and generalize CLI options ([35764fa](https://github.com/matiqueue/relay-bridge/commit/35764fa03e9b4b325265530405e955d7a7760cfb))

## [0.2.0](https://github.com/matiqueue/relay-bridge/compare/relay-bridge-v0.1.0...relay-bridge-v0.2.0) (2026-11-25)


### ⚠ BREAKING CHANGES

* **providers:** delegate_task and request_task_revision no longer accept model "argon". Use "carbon" for the work Argon did.

### Features

* add the relay-bridge skill for Claude Code ([450ef3e](https://github.com/matiqueue/relay-bridge/commit/450ef3e60f61520d918663448c504670c3fb5c2b))
* delegate repository tasks to Gemini through the Antigravity CLI ([205e0ee](https://github.com/matiqueue/relay-bridge/commit/205e0ee87829d42e5e0fb487a50938274581eae8))
* install the skill as a personal skill with npm run skill:install ([e745716](https://github.com/matiqueue/relay-bridge/commit/e74571613ad3a7edce1a1106efb31e29444c89b5))
* **providers:** replace argon with hydrogen and carbon aliases ([1c279f4](https://github.com/matiqueue/relay-bridge/commit/1c279f4c1469d2bca452756108a7d08189a882d3)), closes [#11](https://github.com/matiqueue/relay-bridge/issues/11)
* **tasks:** ask for a model when revising a retired-alias task ([2cb047d](https://github.com/matiqueue/relay-bridge/commit/2cb047df186ab274a755285608af6d763ba77ce6)), closes [#11](https://github.com/matiqueue/relay-bridge/issues/11)
* **tasks:** give every run its own directory for temporary files ([a85b857](https://github.com/matiqueue/relay-bridge/commit/a85b85700c50c2d6e3212d0b8c03ce8a8273877d))


### Bug Fixes

* **tasks:** resume a turn that ended at a command headless mode denied ([2375b57](https://github.com/matiqueue/relay-bridge/commit/2375b571d65a188cc5a0f00a75500ca7238f19a5))
* **tasks:** resume any run that ends without its report ([6c2903a](https://github.com/matiqueue/relay-bridge/commit/6c2903aaa4533f15960447510bd47feb806098a7))
