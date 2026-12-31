# media-glance.nvim: agent instructions

This repository owns a Neovim plugin, the Go viewer server, its browser interface, and their build and test tooling. See
[README.md](README.md) and [CONTRIBUTING.md](CONTRIBUTING.md) (setup, gate inventory, releases). Keep platform
configuration and personal workspace documents out of tracked files; the ignored `*.local.yml` files are the only
per-machine files it reads.

## Build and Test Commands

`mise install` provides the Node.js, pnpm, and ripgrep versions that `.mise.toml` pins. CONTRIBUTING.md lists the rest.

```bash
pnpm install --frozen-lockfile
pnpm run tools            # checksum-verified development tools into .deps
pnpm run setup            # tracked Husky hooks
pnpm run build
pnpm run browser:install
pnpm run test:quick
pnpm run test:integration
pnpm run test:e2e         # scheduled workflow: downloads the real release
pnpm run test:behaviour:coverage
```

`scripts/gates.mjs` declares every gate entry, and hooks and CI run it. Stacks: Go, Lua, JavaScript, shell.

## Development and Delivery

- Check Git status before changing files and preserve unrelated changes. Sync from the latest `origin/main` before plan
  execution or creating a worktree.
- Use a task branch in a worktree at `{repository}/worktrees/<task>`; keep `/worktrees/` ignored. Deliver through a pull
  request, pass required CI, and merge to `main`. Whoever merges immediately removes what that delivery created (clean
  task-owned worktree and branches, build output and cache, and `local-tmp/` scratch) in the same session, then proves
  they are gone. When the owner says propagate, propagasi, adopt, or adopsi to {{some projects}}, land it on
  `origin/main` where one exists, else local `main` (uncommitted is fine), and clean up the delivery's artifacts, build
  cache, and worktrees.
- Follow [Git delivery](docs/reference/git-delivery.md) for task authority, owned branch sync, and recovery. Beyond it,
  deleting what the task did not create, a destructive Git operation, a push, merge, or release, and a write in another
  repository each need the owner's authorization for that one operation.
- Keep changes focused; document public API, configuration, installation, and behavior changes in the same change.
- Commit messages follow Conventional Commits. Never bypass a failing hook or gate. Scratch files go in `local-tmp/`.
- Remove leaked test containers, volumes, and networks only by exact name, found through their compose label
  `com.docker.compose.project.working_dir` under this checkout, never with a blanket prune.

### Merge

Every merge needs all of these:

- The `quality-gate` check is green on the current head.
- The branch is up to date with `main`, and every review conversation is resolved.
- The leak review of that head passed, and the merge is authorized.
- An agent merges only a pull request that has been ready for review for at least 30 minutes. Only the owner waives
  this, for one named pull request.

**Pipeline outage:** a run that is missing, cancelled, or failing because the CI service itself is down is not a pass.
Check the service status, record what you saw, wait, and rerun; never bypass the check. A failure that persists across
unrelated changes is a defect to fix, not an outage.

## Checks and Coverage

Run `pnpm run test:quick` before pushing and `pnpm run test:integration` before declaring a change complete. Keep each
runtime at 99% coverage and start behaviour changes and bug fixes from failing tests. Read
[Checks and Coverage](docs/reference/checks-and-coverage.md) before changing code or tests or when a gate fails. Tracked
configuration and the gate registry win over a general convention; changing a gate is the owner's decision.

## Contracts

- [Runtime Contract](docs/reference/runtime-contract.md) holds what the plugin, server, and release binaries must keep
  true; read it before changing any of them or claims about supported platforms.
- [Go server architecture](docs/reference/architecture.md) holds the layers that `architecture_test.go` enforces.
- Dependency changes follow the [bump policy](docs/reference/dependency-bump-policy.md) and the
  [JavaScript toolchain convention](docs/reference/javascript-toolchain.md). A security waiver needs the owner's
  authorization and a row in the [waiver register](docs/reference/dependency-security-waivers.md).

## Security and Documentation

- This repository is public. Publish no personal paths, host names, credentials, workspace content, or private
  repository history. Retain the MIT license and third-party notices for bundled assets.
- Bind only to loopback. Preserve authenticated routes, host and origin validation, and canonical workspace containment,
  including symlink boundaries. Render untrusted Markdown and media without executing document scripts or raw HTML.
- Never open an environment file, a file under `secrets/` or `credentials/`, a `*.local.yml` file, or a private key,
  anywhere, and never print environment variables. A secret that reaches history is rotated first.
- Never connect to, query, inspect, or change a production database or other production data store directly, whether by
  direct connection, CLI, ORM, script, or MCP/database tool, not even read-only. Give the human only the command text,
  what it does, and what result to paste back; the human reviews and runs it. This does not cover authorized release or
  deploy tooling, health probes, or local, test, and agent-created ephemeral databases.
- Hand each secret step to the operator as one command to run in their own terminal. Never request, handle, or record
  secret values, full outputs, or screenshots, and avoid any script or interaction that prints, echoes, logs, or
  otherwise exposes a secret to the session; diagnose by exit and error codes alone. Without proper secrets management,
  stop at the secret boundary.
- Before every push and merge, a fresh reviewer with no part in the change, run from the maintainer's command center,
  reads every commit at the pinned head against the three leak classes. That reviewer is read-only and never posts; the
  author may post its verdict unchanged. A self-judged record, or one without that reading, is fabrication; a review
  that cannot start blocks like a finding.
- Document real, tested commands. A partial or failing gate is not a passing result. Diagrams are Mermaid, top to
  bottom.

## Local Context and Remote Dispatch

- When a task needs a project, vault, or machine outside this checkout, run `./rhino context list` first. Its values
  come from the ignored `agent-context.local.yml`, shaped like
  [agent-context.local.example.yml](agent-context.local.example.yml). Never open or commit that file, or copy a listed
  value into published text.
- Do not dispatch this repository's work to another machine from this checkout; remote dispatch rules live with the
  maintainer's command center.
