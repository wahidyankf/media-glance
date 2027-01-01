# Development tooling

`cli.mjs` exposes the package commands through `tooling.mjs`; its `vulncheck` command runs the pinned govulncheck.
`gates.mjs` declares every gate entry and takes `GOTOOLCHAIN` from `tools.mjs`, `gate-runner.mjs` runs them, and
`wiring.mjs` checks that hooks and workflows dispatch them, that the CONTRIBUTING.md inventory matches the registry, and
that only `tools.mjs` states the golangci-lint version. `command.mjs` stops failed subprocesses. `coverage.mjs` holds
the per-runtime 99% floor. `tools.mjs` explicitly installs checksum-verified development tools, states the Go toolchain
as `goToolchain`, and pins golangci-lint, NilAway, and govulncheck, building each with `go install` under that
toolchain. Checks install no tools automatically; the Go unit entry downloads its modules first, before the network is
denied for the unit run, and measures coverage over the root package, `./internal/...`, and `./web`.

Each unit entry generates fresh reports, validates the complete authored-source inventory of its runtime, and enforces
99% independently for Go statements and Lua/JavaScript executable lines. The build stages pinned renderer modules
without source maps, isolates vendored Go source, and embeds assets into the server. Release builds create the four
macOS/Linux executables and checksum files. See the root contributor guide for commands and prerequisites.

The pinned Mermaid 11.16.1 staging step applies one fail-closed ER compatibility patch: explicit class/node fills cover
attribute rows; unstyled rows keep normal theme stripes. It verifies the exact expression occurs once before changing
the copied graph. Installed upstream files remain unchanged. Update the patch only after inspecting a changed renderer
and rerunning the style-preservation regressions.

Two shell checks keep protected paths out of Git, and the `protected-paths-tests` entry tests both:

- `check-tracked-paths.sh`: refuses a secret or machine-local path anywhere in the Git index;
  `check-tracked-paths.test.sh` proves it.
- `protected-paths-ignore.test.sh`: proves that Git ignores every protected path, in any letter case, so that a search
  which follows the ignore rules lists none of them.
