# Contributing to media-glance.nvim

External contributions are currently closed. Forks remain welcome under the MIT license.

Work on a branch in a worktree at `{repository}/worktrees/<task>` and submit a pull request. Changes must pass
the required CI before merging to `main`. After merge, remove only your clean task worktree and task branch.
Keep personal configuration and workspace documents outside the repository.

Keep user instructions in the [documentation tree](docs/README.md) and editor help in `doc/media-glance.txt`
consistent with the affected implementation. Root README examples should take a new user from installation to a
working preview; contributor automation belongs here or in the [workflow guide](.github/workflows/README.md).

## Tools and setup

Use Node.js 24.16.0, npm 11.11.0, Go 1.26.8, golangci-lint 2.11.3, Neovim 0.10 or later, ShellCheck, and shfmt.
These are contributor tools; users running a release binary do not need Node.js or Go.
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
for Go, StyLua for Lua, shfmt for shell). Every commit message must follow Conventional Commits; the
commit-msg hook lints it through commitlint (`commitlint.config.mjs` extends the conventional config).
Before pushing, the pre-push hook runs
fresh unit tests and the coverage gate, then format and lint checks. Never bypass them.

`tools` explicitly downloads checksum-verified development tools into the ignored `.deps` directory:
LuaCov 0.17.0, StyLua 2.5.2, and LuaLS 3.19.1. Checks do not download missing tools. They use Neovim's installed
runtime definitions when checking Lua. Install golangci-lint 2.11.3 on your development PATH.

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

`test:quick` checks formatting and lint, then runs the Go, Lua, and JavaScript unit suites, then the behaviour check.
Each unit suite regenerates its own report and requires at least 99% for its runtime's statements or executable lines. Integration and end-to-end tests do not count toward that number. The gate includes
all authored production sources, including command entry points, installer, lifecycle, frontend, and build tooling.
Only vendor, generated output, fixtures, and test code are excluded. Missing, stale, empty, or incomplete reports fail.

## Agent harness policy

The supported agent harness is `muse`. `.muse/hooks.json` sends every `PreToolUse` tool call through the
`.muse` adapter to `scripts/agent-policy-hook.sh --harness muse`. Read, write, and shell inputs referencing
a `.env` file are denied; other valid payloads are allowed and failures refuse the tool. Verify with
`bash .muse/hooks/run-policy-hook.test.sh`; `test:quick` runs it in its lint-format entry.

`test:integration` runs the Go race and integration suites, the isolated Neovim runtime tests, the Node integration
tests, and the browser journeys. The browser journeys are integration tests: they drive a local viewer on this machine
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
