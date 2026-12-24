# GitHub workflows

`pr-quality-gate.yml` runs the quality gate for pull requests, pushes to `main`, release tags matching `v*`, and manual
workflow dispatches. `e2e.yml` runs the installer end-to-end test on a weekly schedule, on pushes to `main`, and on
manual dispatch. Both use native contributor tools and pin GitHub Actions to exact commits.

## Required checks

`pr-quality-gate.yml` has one job for each pull-request registry entry. Each job calls
`node scripts/cli.mjs gate pull-request --entry <id>`, so every command comes from `scripts/gates.mjs`. The
`quality-gate` job is the single required check. It fails unless every other job succeeds, and a skipped or cancelled
job counts as a failure.

The unit-go, unit-js, integration-go, and integration-js jobs run on `ubuntu-24.04` and `macos-15`. The Lua unit and
integration jobs run on Linux with Neovim 0.10.4 and 0.12.5, and on macOS with Neovim 0.12.5. The other jobs run on
Linux. The Go jobs, the Lua integration job, and the integration-js job build the viewer first, because their tests
serve the built binary and the embedded browser assets. The integration-js job also installs Chromium with
`pnpm run browser:install` and runs the browser journeys.

The unit-go, unit-lua, and unit-js jobs deny the network to their unit tests with `unshare -rn` where the host allows
it. On the Linux legs, a step first sets `kernel.apparmor_restrict_unprivileged_userns=0`, because Ubuntu 24.04
otherwise blocks unprivileged user namespaces, and then checks that `unshare -rn true` works. In CI, a denial that
cannot be made fails its entry. macOS has no `unshare`, so its legs print the platform limit and rely on the lint layer,
which bans network calls in unit tests.

The staged-environment, repo-config, word-budget, harness-adapters, remote-dispatch-refusal, and harness-tests jobs
check the coding-agent setup. They use Git, Node.js, and the pinned `./rhino` launcher directly. The harness-tests job
installs ripgrep for one search probe. A fresh checkout holds no generated agent adapter, and none of these jobs needs
one.

The global checker-integration job installs the frozen pnpm dependencies and runs the JavaScript toolchain checker's Git
and subprocess fixtures. These are integration tests. The independent unit-js job measures production coverage against
the 99% floor.

The commit-message and leak-scan jobs check the pull request's base and head commits. On a push they check the pushed
range. On a tag push or a manual run they check the commits since the merge base with `origin/main`.

## End-to-end test

`e2e.yml` installs pinned Neovim 0.12.5 and runs `node scripts/cli.mjs gate scheduled --entry e2e`, which runs
`test/lua/e2e.lua`. The test downloads the plugin's matching release from GitHub, installs it for the runner through the
installer's checksum verification, and checks the binary's version. It stays outside the pull-request gate, so a release
or network failure surfaces on the next scheduled or main run.

## Release artifacts

On release-tag runs, the `release-build` job waits for `quality-gate` to pass. It builds four standalone executables for
macOS/Linux on arm64/amd64, plus the checksum manifest and individual checksum files, and uploads them as the
`release-binaries` workflow artifact. That artifact expires 2 days after the tag run, so verification and attaching must
finish inside that window. Publishing a GitHub release is a separate maintainer action; the workflow does not create one
automatically. See [contributor release guidance](../../CONTRIBUTING.md#releases).

Contributor downloads use the checksum-verified tool bootstrap and pinned Neovim assets. `pnpm run tools` also builds
the golangci-lint, NilAway, and govulncheck versions pinned in `scripts/tools.mjs`, so each job that runs it sets up Go
first. The pinned mise action supplies Node.js 24.24.0 and pnpm 12.29.0 from `.mise.toml`. Jobs that need JavaScript
dependencies run `pnpm install --frozen-lockfile`. Browser tests use the project-local Playwright cache.

The product landing page is the repository's [root README](../../README.md). Automation documentation lives here so it
does not replace that page through GitHub's `.github/README.md` precedence.
