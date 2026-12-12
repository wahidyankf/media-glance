# Development tooling

`cli.mjs` exposes the package commands through `tooling.mjs`; its `vulncheck` command runs the pinned govulncheck.
`gates.mjs` declares every gate entry and takes `GOTOOLCHAIN` from `tools.mjs`, `gate-runner.mjs` runs them, and
`wiring.mjs` checks that hooks and workflows dispatch them, that the CONTRIBUTING.md inventory matches the registry,
and that only `tools.mjs` states the golangci-lint version. `command.mjs` stops failed subprocesses. `coverage.mjs`
holds the per-runtime 99% floor. `tools.mjs` explicitly installs checksum-verified development tools, states the Go
toolchain as `goToolchain`, and pins golangci-lint, NilAway, and govulncheck, building each with `go install` under
that toolchain. Checks install no tools automatically; the Go unit entry downloads its modules first, before the
network is denied for the unit run, and measures coverage over the root package, `./internal/...`, and `./web`.

Each unit entry generates fresh reports, validates the complete authored-source inventory of its runtime, and
enforces 99% independently for Go statements and Lua/JavaScript executable lines. The build stages pinned renderer modules
without source maps, isolates vendored Go source, and embeds assets into the server. Release builds create the four
macOS/Linux executables and checksum files. See the root contributor guide for commands and prerequisites.

The pinned Mermaid 11.16.1 staging step applies one fail-closed ER compatibility patch: explicit class/node fills
cover attribute rows; unstyled rows keep normal theme stripes. It verifies the exact expression occurs once before
changing the copied graph. Installed upstream files remain unchanged. Update the patch only after inspecting a
changed renderer and rerunning the style-preservation regressions.

The harness scripts serve the coding-agent setup, and each has a test beside it or in the `harness-tests` entry:

- `agent-policy-hook.sh`: the path policy that the Muse hook and the Pi extension ask.
- `pi-guard.mjs`: what the Pi extension asks that policy about; it is part of the JavaScript coverage inventory.
- `check-tracked-paths.sh`: refuses a secret or machine-local path anywhere in the Git index.
- `generate-local-adapters.sh`: generates this machine's agent adapters; Git hooks, `prepare`, and session starts call
  it, and it never fails them.
- `check-remote-dispatch-refusal.sh`: keeps the refusals that the remote-dispatch rule states.
- `pi-agent-policy.test.sh`: loads the Pi guard against a disposable checkout.
