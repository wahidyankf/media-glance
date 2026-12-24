---
description: >-
  Holds this repository's rules for its gate runner, the checks to run, the coverage floor, and test-first cycles.
when_to_use: >-
  Use before changing code or tests, before declaring a change complete, or when a coverage or test gate fails.
---

# Checks and Coverage

- The repository adopts the published test-and-gate standard, following ose-rules catalog commit
  `b7a87b7718ea82515bacb453bf48c92aecb6baf4`, as its own node runner: `scripts/gates.mjs` holds the gate entries and
  `scripts/gate-runner.mjs` runs them, with neither a catalog nor a scheduler.
- Run `pnpm run test:quick` before pushing. The pre-push hook runs the leak scan over the pushed range, and the
  pre-commit hook formats staged files, then runs the tracked-path guard. Every gate hook calls
  `node scripts/cli.mjs gate <surface>`, and the registry in `scripts/gates.mjs` holds the entries. The `post-merge` and
  `post-checkout` hooks are no gates: they only generate this machine's agent adapters.
- Before declaring a change complete, run `pnpm run test:quick` and `pnpm run test:integration`. Browser journeys are
  integration tests. The end-to-end test, which downloads the real release, runs through `pnpm run test:e2e` in the
  scheduled workflow.
- Maintain at least **99% independently** for Go statement coverage, Lua executable-line coverage, and JavaScript
  executable-line coverage. Do not average the runtimes or count integration/end-to-end tests toward the unit gate.
- Include every authored production source in the coverage inventory, including CLI, lifecycle, installer, frontend, and
  build/gate tooling, and Pi's and OpenCode's bindings. Exclude only vendor code, generated output, fixtures, and test
  code. The coverage runtimes are Go, Lua, and JavaScript with its TypeScript binding. Shell scripts have no coverage
  measure here; the lint entry checks them.
- Keep the Go server's layers apart as the [Go server architecture](../../docs/reference/architecture.md) describes.
  `architecture_test.go` fails on an import that crosses a layer or a package that fits no layer. The `lint-format`
  entry runs golangci-lint, with every linter on except the reasoned disables in `.golangci.yml`, then NilAway and
  govulncheck; fix a finding rather than silencing it, and give any `//nolint` the linter name and a reason.
- Reject empty, incomplete, or stale coverage reports. Do not lower thresholds, omit uncovered source, disable tests, or
  add exclusions to make a gate pass.
- Test behavior at its owning boundary. Use meaningful unit tests for decisions and error paths; use isolated host,
  HTTP, filesystem, and browser tests for runtime interactions. Add a regression test for a behavior defect.
- For lifecycle changes, verify cleanup of servers, streams, watchers, goroutines, file descriptors, and retained
  memory. Test fixtures must stop only their own processes and must never modify a contributor's live workspace.
- During a TDD cycle, run only the check covering the current item to demonstrate Red and Green. Do not run the whole
  automated suite except end-to-end tests to prove a single item.
- New/changed behaviour and bug fixes start from a failing test.
- When a plan delivers work in batches (one pull request or delivery boundary at a time), the TDD cycle may run per
  batch instead of per scenario, so planned work does not pay a full red-green ceremony for every scenario: write the
  batch's tests first from its scenarios before any production change; run one focused RED run where every scenario's
  test fails for its stated reason, grouped in one batch record, repairing any passing test before implementation;
  implement the batch, then run the identical selection to GREEN with the selection frozen between RED and GREEN;
  refactor inside the batch only while the selection is green, adding a behaviour change noticed along the way to the
  batch's tests or its own cycle; run the full applicable regression and touched end-to-end flows only at the phase or
  push boundary; do not repeat an accepted RED whose tests and production code are unchanged. A batch is one cohesive
  behaviour slice sharing a boundary and fixtures; unrelated failures in one RED run mean the batch is too large, so
  split it. Small single-scenario changes and single bug fixes keep the per-scenario cycle. This changes run and
  evidence granularity only: it never permits writing tests after the code, and existing scope exemptions are unchanged.
- At the end of each plan phase, and before pull request ready-for-review or session end as a safety net, run the whole
  automated suite except full end-to-end tests, plus only the affected end-to-end flow. A full end-to-end run is never a
  completion condition for plan execution or a plan phase; the full end-to-end test runs only in its scheduled workflow.
  Keep local end-to-end runs selective to the touched flow.
- Before starting plan execution or creating a new worktree, sync the execution checkout from the latest `origin/main`.
