# media-glance.nvim Contributor Instructions

This repository owns the Neovim plugin, Go viewer server, browser interface, and their build and test tooling. Keep
platform configuration and personal workspace documents out of tracked files; the ignored `repo-config.local.yml` and
`agent-context.local.yml` are the only per-machine files it reads.

## Development and Delivery

- Read the affected source and check Git status before changing files. Preserve unrelated changes.
- Before plan execution or creating a worktree, sync the checkout from the latest `origin/main`.
- Use a task branch in a worktree at `{repository}/worktrees/<task>`; keep `/worktrees/` ignored. Deliver through a pull
  request, pass required CI, and merge to `main`. Whoever merges immediately removes what that delivery created — clean
  task-owned worktree and branches, build output and cache, and `local-tmp/` scratch — in the same session, then proves
  they are gone. Waiting violates this; no check gates it, because only the delivering actor can prove authorship. When
  the owner says propagate, propagasi, adopt, or adopsi to {{some projects}}, land it on `origin/main` where one exists,
  else local `main` (uncommitted is fine), and clean up the delivery's artifacts, build cache, and worktrees.
- Keep changes focused; document public API, configuration, installation, and behavior changes in the same change.
- Use native checks; do not require an external governance catalog or resource scheduler to contribute.
- Run `pnpm run setup` to configure the tracked Husky hooks in `.husky/`. The pre-commit hook formats staged files, then
  refuses a secret or machine-local path in the index; commit messages must follow Conventional Commits (the commit-msg
  hook enforces it). Never bypass a failing hook.
- Follow [Git delivery](docs/reference/git-delivery.md) for ongoing task authority, owned branch sync, and recovery.
- Remove leaked test containers, volumes, and networks only by exact name, found through their compose label
  `com.docker.compose.project.working_dir` under this checkout, never with a blanket prune.

## Checks and Coverage

Run `pnpm run test:quick` before pushing and `pnpm run test:integration` before declaring a change complete. Keep each
runtime at 99% coverage and start behaviour changes and bug fixes from failing tests. At plan phase end,
ready-for-review, and session end, run the whole suite except full e2e, plus the affected e2e flow.
[Checks and Coverage](repo-governance/repository/checks-and-coverage.md) holds the full rules; read it before changing
code/tests or when a gate fails.

## Runtime Contract

[Runtime Contract](repo-governance/repository/runtime-contract.md) holds what the plugin, server, and release binaries
must keep true; read it before changing any of them or claims about supported platforms.

## Security and Documentation

- Bind only to loopback. Preserve authenticated routes, host/origin validation, and canonical workspace containment,
  including symlink boundaries. Render untrusted Markdown and media without executing document scripts or raw HTML.
- Never connect to, query, inspect, or change a production database or other production data store directly, whether by
  direct connection, CLI, ORM, script, or MCP/database tool, not even read-only. For production, give the human only the
  query or command text, one line on what it does, and what result to paste back; the human reviews and runs it. This
  limits only an agent's direct production data access. It does not cover release or deploy tooling the user has
  authorized (including its migration and convergence steps), health, readiness, and revision probes, or local data such
  as a vault, local files, and local, test, and agent-created ephemeral databases.
- Publish no personal paths, credentials, workspace content, or private repository history. Retain the MIT license and
  third-party notices for bundled assets.
- Never open or read private-key contents anywhere, including outside every repository. Each secret step is exactly one
  copy-ready command carrying its working directory, placed on the operator clipboard; the operator runs it in their own
  terminal, entering each secret at a hidden prompt only, and replies with the success word the step names; continue
  only on it. Never request, handle, or record secret values, full outputs, or screenshots, and avoid any script or
  interaction that prints, echoes, logs, or otherwise exposes a secret to the session; diagnose by exit and error codes
  alone; only local-development secrets (loopback services, dummy/example values such as `.env.example`) may appear in
  records. Open the secret session only inside the phase that needs it and lock it before any review, pause, or PR
  handoff. Allow agent-assisted delivery only with a proper pipeline and secrets management (tracked wrapper, closed
  one-word outputs, leak screens, green gates); elsewhere stop at the secret boundary. Delegate the leak review's
  reading and judging to a fresh-context subagent with no part in authoring the change — read-only, never posting — and
  post its verdict unchanged on behalf of the user, so no human reviewer is on the merge path. Operate the leak review
  only after that subagent reads every commit at the pinned head against the three leak classes; a self-judged record,
  or a record without that reading, is fabrication. A failed spawn blocks the push or merge exactly as a finding does.
- Write clear contributor-facing documentation with real, tested commands. Explain limitations and failed checks
  honestly; a partial or failing gate is not a passing result.

## Coding Agents

- Canonical agents live in [agents/](agents/README.md), skills in [.agents/skills/](.agents/skills/README.md), and the
  rules they cite under [repo-governance/](repo-governance/README.md). Edit those sources, then run
  `./rhino harness adapters generate`. Never edit a generated route.
- Skill routes and `CLAUDE.md` are committed. Agent adapters are generated on each machine and ignored: see
  [Harness Adapters](repo-governance/development/agents/harness-adapters.md).
- One person's models go in the ignored `repo-config.local.yml`: see
  [Local Configuration](repo-governance/conventions/structure/local-configuration.md).
- Read [Standards and Precedence](repo-governance/repository/standards.md) before following an adopted document: where
  one disagrees with this file or a tracked configuration, this repository wins.

## Local Context

When a task needs a project, vault, or machine outside this checkout, run `./rhino context list` first and follow
[Local Agent Context](repo-governance/conventions/structure/local-agent-context.md). Its values come from the ignored
`agent-context.local.yml`. Never open or commit that file, or copy a listed value into published text.

## Remote Dispatch

Dispatch compute only to the machines the context listing names, under the conditions of
[Remote Dispatch](repo-governance/development/workflow/remote-dispatch.md); with none listed, do not dispatch.
