---
description: >-
  Records which ose-rules artifacts this repository adopted and at which commit, what they authorize here, and which of
  this repository's rules override them.
when_to_use: >-
  Use before following an adopted document, when adopting from the catalog, or when asking where an agent, skill, or
  rule came from.
---

# Standards and Precedence

## What Was Adopted

The agents in [agents/](../../agents/README.md), the skills in [.agents/skills/](../../.agents/skills/README.md), the
rules they cite, and the machine-local customization rules were adopted by explicit copy from ose-rules at commit
`3fc68b4`. A copied rule links to the catalog at that commit for a document this repository did not adopt. No plan
system was adopted. Contributing needs neither the catalog nor a resource scheduler.

## Authorization

No adopted document grants a standing permission. The only task authority this repository records is in
[AGENTS.md](../../AGENTS.md) and [Git delivery](../../docs/reference/git-delivery.md). Beyond it, each of these needs
the owner's authorization for that one operation: deleting anything the task did not create; a destructive Git
operation; a push, merge, or release; and writing in another repository. No hook is bypassed: AGENTS.md says never to
bypass a failing one.

Remote compute goes only to machines that the local agent context lists, under the conditions of
[Remote Dispatch](../development/workflow/remote-dispatch.md). Production data stores stay closed to agents, as
AGENTS.md states.

## Releases and Deployment

This repository deploys nothing, so the releaser agent has no deploy target and its Deploy mode refuses. A release
follows [Releases](../../CONTRIBUTING.md#releases): a tag run builds the artifacts, and a maintainer attaches them.

## Stacks

The stacks are [Go](../development/quality/stacks/golang-standards.md),
[Lua](../development/quality/stacks/lua-standards.md) run inside Neovim,
[JavaScript](../development/quality/stacks/javascript-standards.md), and
[shell](../development/quality/stacks/shell-standards.md). The browser interface is plain JavaScript, so the React and
TypeScript rules that an adopted skill points to do not apply.

## Precedence

Where an adopted document disagrees with [AGENTS.md](../../AGENTS.md), [CONTRIBUTING.md](../../CONTRIBUTING.md), a
tracked configuration, the gate registry in `scripts/gates.mjs`, or a document in this directory, this repository wins.
In particular:

- The lint, type check, format, test, and coverage settings are the tracked ones. A stack standard asks for more in
  places, such as type-checked JavaScript; changing a gate is the owner's decision.
- [Hook Verification](../development/workflow/hook-verification.md) describes an authorized bypass. This repository has
  none.
- Work happens in `{repository}/worktrees/<task>`. Set it up with `pnpm install --frozen-lockfile`, `pnpm run tools`,
  and `pnpm run setup`.
- Scratch files belong in the ignored `local-tmp/`.
- This repository tracks no environment template and pins no compute guard.
- A procedure that needs a plan, an agent, or a tool this repository did not adopt is not available here; say so instead
  of improvising it.
