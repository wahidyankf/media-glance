---
description: >-
  States when machine-local agent adapters are generated without being asked, how long that may take, and why a failure
  never blocks.
when_to_use: >-
  Use when changing a Git hook, an install step, or a session-start hook that generates adapters, or when adapters are
  missing or stale on a machine.
---

# Adapter Generation Hooks

One tracked script, [generate-local-adapters.sh](../../../../scripts/generate-local-adapters.sh), runs
`./rhino harness adapters generate --local`, which writes only the machine-local families. Every hook calls that script
rather than the generator.

## The Script's Contract

- It exits `0` always. A failed, refused, or slow run prints one warning to stderr with the command to run by hand.
- It does nothing when `CI` is set, because no harness runs there.
- This repository pins no compute guard, so the script holds no resource boundary of its own.
- It waits at most 60 seconds for generation, then sends `TERM` and waits at most 15 more. It kills nothing outright.

A generation hook never fails or stalls the Git operation, install, or session that runs it: stale adapters are a
nuisance, a blocked checkout is lost work. Both Git hooks do nothing when the checked-out revision has no script.

## Where It Runs

- After a merge: the `post-merge` Git hook.
- After a branch change: the `post-checkout` Git hook, when Git passes `1` as its third argument.
- Dependency install: the `prepare` script that `pnpm install` and `pnpm install --frozen-lockfile` run.
- Session start: Claude Code (`.claude/settings.json`), Codex (`.codex/hooks.json`), Command Code
  (`.commandcode/settings.json`), Muse (`.muse/hooks.json`), OpenCode (`.opencode/plugins/generate-adapters.ts`), and Pi
  (`.pi/extensions/generate-adapters.js`).
- A new worktree: `git worktree add` runs that tree's `post-checkout` hook once `pnpm run setup` has configured the
  hooks, and its first `pnpm install --frozen-lockfile` runs `prepare`.

A harness may require trust before it runs a project hook, and may read its agent list before the hook ends, so a new
adapter can first appear in the next session. No live session of any harness has been observed running these bindings.

## Rebasing Pulls

A `git pull --rebase` with no local commit fast-forwards and runs `post-merge`. With diverged commits it checks out the
upstream commit, which runs `post-checkout`, before it replays the local ones, and runs no `post-merge`. Run the script
afterwards when a replayed commit changes an agent or its profile.

## Enforcement

The `harness-tests` gate drives the script with a stub generator through each failure and every declared binding.
Whether an installed harness runs its hook is unenforced by decision: only a live session shows it.
