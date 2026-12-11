# Contributing to media-glance.nvim

External contributions are currently closed. Forks remain welcome under the MIT license.

Work on a branch in a worktree at `{repository}/worktrees/<task>` and submit a pull request. Changes must pass
the required CI before merging to `main`. After merge, remove only your clean task worktree and task branch.
Keep personal configuration and workspace documents out of tracked files. The ignored `repo-config.local.yml` and
`agent-context.local.yml` are the only per-machine files a checkout holds for this; see
[the agent instructions](AGENTS.md#local-context).

Keep user instructions in the [documentation tree](docs/README.md) and editor help in `doc/media-glance.txt`
consistent with the affected implementation. Root README examples should take a new user from installation to a
working preview; contributor automation belongs here or in the [workflow guide](.github/workflows/README.md).

## Tools and setup

Use Node.js 24.16.0, npm 11.11.0, Go 1.26.12, Neovim 0.10 or later, ShellCheck, and shfmt. The golangci-lint,
NilAway, and govulncheck versions are pinned in `scripts/tools.mjs`, and `npm run tools` installs them.
These are contributor tools; users running a release binary do not need Node.js or Go. The harness tests also use
ripgrep for one search probe, which reports a skip without it.
The Node versions are recorded in `package.json`; JavaScript dependencies are pinned in `package-lock.json`.
The Go commands select the recorded toolchain. CI pins its Neovim and instrument downloads.

```bash
npm ci
npm run tools
npm run setup
npm run build
npm run browser:install
```

`setup` enables the tracked hooks in `.husky` through `core.hooksPath`. Before committing, the pre-commit hook
checks staged files with lint-staged (Biome for JavaScript, Prettier for documents, gofmt and `go mod edit`
for Go, StyLua for Lua, shfmt for shell), then refuses a secret or machine-local path anywhere in the Git index.
Every commit message must follow Conventional Commits; the commit-msg hook lints it through commitlint
(`commitlint.config.mjs` extends the conventional config). Before pushing, the pre-push hook runs the leak scan over
the pushed range and nothing else. Run `npm run test:quick` yourself first. Never bypass the hook.

`npm ci` and `npm install` run `prepare`, which generates this machine's coding-agent adapters and never fails the
install. The `post-merge` and `post-checkout` hooks do the same, as
[Adapter Generation Hooks](repo-governance/development/agents/harness-adapters/004-adapter-generation-hooks.md)
states. To choose your own models, copy `repo-config.local.example.yml` to the ignored `repo-config.local.yml` and
run `./rhino harness adapters generate`. To tell agents about other places and machines, copy
`agent-context.local.example.yml` to `agent-context.local.yml` and check it with `./rhino context list`. A linked
worktree reads the primary checkout's copies unless it holds its own.

`tools` explicitly downloads checksum-verified development tools into the ignored `.deps` directory:
LuaCov 0.17.0, StyLua 2.5.2, and LuaLS 3.19.1. It also builds the golangci-lint, NilAway, and govulncheck versions
pinned in `scripts/tools.mjs` into `.deps/bin` with `go install`. Checks do not download missing tools. They use
Neovim's installed runtime definitions when checking Lua.

Browser installation uses `.deps/playwright` and disables browser cache garbage collection. Tests use the same
project cache, preserving browsers used by other projects.

A source build prepares the pinned Mermaid graph, replaces its known math chunk with patched KaTeX, and embeds the
result in `build/media-glance`. Source builds need development tools; running the installed viewer does not.

## Checks

```bash
npm run test:quick
npm run test:integration
npm run test:e2e
npm run test:behaviour:coverage
```

`test:quick` checks formatting and lint, then runs the Go, Lua, and JavaScript unit suites, the behaviour check, and
the configuration, word-budget, adapter, and remote-dispatch checks.
Each unit suite regenerates its own report and requires at least 99% for its runtime's statements or executable lines. Integration and end-to-end tests do not count toward that number. The gate includes
all authored production sources, including command entry points, installer, lifecycle, frontend, build tooling, and
the Pi and OpenCode bindings. Only vendor, generated output, fixtures, and test code are excluded. Shell scripts have no
coverage measure; `lint-format` checks them. Missing, stale, empty, or incomplete reports fail.

Where the host allows it, the unit suites run with the network denied, using `unshare -rn`. In CI on Linux a denial
that cannot be made fails the unit entry. On macOS there is no `unshare`, so the lint layer, which bans network calls
in unit tests, is the control there.

## Gate inventory

Each command runs as `node scripts/cli.mjs <command>`. Each row is one entry of the registry in `scripts/gates.mjs`.
Its Target or command column names the package target that runs it, or the gate command that dispatches it. The
`test:quick` target runs the lint, unit, and behaviour entries and the four harness checks.

| Entry                     | Surfaces                 | What it checks                | Target or command                           |
| ------------------------- | ------------------------ | ----------------------------- | ------------------------------------------- |
| `format-staged`           | pre-commit               | Format and lint staged files  | `gate pre-commit`                           |
| `staged-environment`      | pre-commit, pull-request | No secret or local path       | `gate pre-commit`                           |
| `commit-message`          | commit-msg               | Commit message format         | `gate commit-msg --message-file <file>`     |
| `leak-scan`               | pre-push                 | Leaks in each pushed range    | `gate pre-push --push-updates-stdin`        |
| `lint-format`             | pull-request             | Formatters and linters        | `npm run test:quick`                        |
| `unit-go`                 | pull-request             | Go unit tests, 99% statements | `npm run test:quick`                        |
| `unit-lua`                | pull-request             | Lua unit tests, 99% lines     | `npm run test:quick`                        |
| `unit-js`                 | pull-request             | JavaScript unit, 99% lines    | `npm run test:quick`                        |
| `behaviour-coverage`      | pull-request             | Behaviour corpus binding      | `npm run test:behaviour:coverage`           |
| `repo-config`             | pull-request             | Configuration is usable       | `npm run test:quick`                        |
| `word-budget`             | pull-request             | Agent documents fit budget    | `npm run test:quick`                        |
| `harness-adapters`        | pull-request             | Committed routes are current  | `npm run test:quick`                        |
| `remote-dispatch-refusal` | pull-request             | Dispatch rule keeps refusals  | `npm run test:quick`                        |
| `harness-tests`           | pull-request             | Guard and hook behaviour      | `npm run test:integration`                  |
| `integration-go`          | pull-request             | Go race and integration tests | `npm run test:integration`                  |
| `integration-lua`         | pull-request             | Neovim runtime tests          | `npm run test:integration`                  |
| `integration-js`          | pull-request             | Node tests, browser journeys  | `npm run test:integration`                  |
| `commit-messages`         | pull-request             | Commit messages in PR range   | `gate pull-request --entry commit-messages` |
| `leak-scan-range`         | pull-request             | Leaks in PR range and tree    | `gate pull-request --entry leak-scan-range` |
| `verify-clean`            | pull-request             | Formatters leave tree clean   | `gate pull-request --entry verify-clean`    |
| `wiring`                  | pull-request             | Hooks, workflows, registry    | `gate pull-request --entry wiring`          |
| `e2e`                     | scheduled                | Installer test, real release  | `npm run test:e2e`                          |

## Standards status

The repository adopts the published test and gate standard, which its own runner implements. The table records each
module of that standard.

| Module                      | Status  | Where the repository implements it                                   |
| --------------------------- | ------- | -------------------------------------------------------------------- |
| 001-registry-and-dispatch   | adapted | `scripts/gates.mjs`, run by `scripts/gate-runner.mjs`                |
| 002-surface-placement       | adopted | `scripts/wiring.mjs` enforces the lists                              |
| 003-pull-request-scope      | adopted | `.github/workflows/pr-quality-gate.yml`, job `quality-gate`          |
| 004-test-levels-and-targets | adopted | `package.json`, the four `test:*` targets                            |
| 005-behaviour-corpus        | adopted | `specs/behaviours`, checked by `./rhino behaviour coverage validate` |
| 006-coverage-floor          | adopted | `scripts/coverage.mjs` and `scripts/tooling.mjs`, 99% per runtime    |
| 007-conformance-record      | adopted | The Gate inventory table in this file                                |

Module 001 is adapted: its registry is `scripts/gates.mjs`, not a RHINO gates section. The four targets of module 004
are `test:quick`, `test:integration`, `test:e2e`, and `test:behaviour:coverage`.

## Agent harness policy

[The agent instructions](AGENTS.md#coding-agents) hold the shared rules. Skill routes are committed for Claude Code, and
agent adapters for Claude Code, Codex, OpenCode, Command Code, Muse, and Pi are generated on each machine. Only two
harnesses have a tracked path guard, both asking `scripts/agent-policy-hook.sh`:

- Muse: `.muse/hooks.json` sends every `PreToolUse` tool call through the `.muse` adapter with `--harness muse`. Read,
  write, and shell inputs referencing a `.env` file are denied; other valid payloads are allowed and failures refuse the
  tool. Verify with `bash .muse/hooks/run-policy-hook.test.sh`; the lint-format entry runs it.
- Pi: `.pi/extensions/agent-policy.js` asks with `--harness pi`, which also protects `secrets` and `credentials`
  folders, as
  [Pi Policy Extension](repo-governance/development/agents/harness-adapters/005-pi-policy-extension.md) states. Verify
  with `bash scripts/pi-agent-policy.test.sh`; the harness-tests entry runs it.

No other harness has a tracked guard here, so for them the rules are instructions only. No live session of any harness
has been observed running the bindings of this section.

## Integration, end-to-end, and resource tests

`test:integration` runs the Go race and integration suites, the isolated Neovim runtime tests, the Node integration
tests, the browser journeys, and the harness tests. The browser journeys are integration tests: they drive a local viewer on this machine
with no real secret, and they exercise focused files, Mermaid, independent media zoom, external writes, sidebar
position, and stale navigation responses. `test:e2e` runs the installer end-to-end test: it downloads the matching
release from GitHub, installs it for this host through the installer's checksum verification, and checks the binary.
It needs the network, so only the scheduled workflow runs it. Each target calls `scripts/cli.mjs` directly; no alias
exists.

Resource regression tests repeatedly open streams, change watcher sets, and render files. They require watcher and
file-descriptor cleanup, bounded settled goroutine counts, and post-GC retained heap within a 2 MiB growth budget.
Fixtures must not modify an existing workspace or stop a server owned by another session.

## Releases

```bash
npm run release:build
```

This builds four `CGO_ENABLED=0` executables in `dist`, plus `checksums.txt` and individual `.sha256` files:
macOS and Linux, each on arm64 and amd64. A release must pass the complete suite and an offline smoke test of the
binary copied away from the checkout. Keep the plugin tag and binary version in sync. Preserve dependency licenses
and review the expected Mermaid math chunk before updating renderer pins.

Tag CI waits for the complete matrix before uploading the `release-binaries` artifact; it does not publish a
GitHub release automatically. A maintainer verifies the artifact checksums and expected platforms before attaching
executables, checksums, the MIT license, and third-party notices to the matching release. The artifact expires 2 days
after the tag run, so verification and attaching must finish inside that window. The release binary and Lua installer
must agree on version and protocol.
