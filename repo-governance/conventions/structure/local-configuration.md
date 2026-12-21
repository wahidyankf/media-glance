---
description: >-
  Keeps shared harness policy committed while each person binds their own models and efforts in an ignored override
  file, with a tracked made-up example, a commit guard, and a linked-worktree fallback.
when_to_use: >-
  Use when a contributor wants another model or effort than the committed one, when adding a local override key or
  example, or when generation refuses a local file.
---

# Local Configuration

A repository commits its harness policy. How one person wants a shared tool to run on their machine goes in a local
override that is never committed. Without the override, everyone gets the committed values.

The recommended adapter is RHINO's `harness.machine-local` group, which names the override and its example. The usual
names are `repo-config.local.yml` and `repo-config.local.example.yml`.

## What the Override May Change

| Key                       | Binds                                         |
| ------------------------- | --------------------------------------------- |
| `agent_tiers.<tier>`      | a model, with an optional effort, per profile |
| `agents.<name>.tier`      | another declared tier for one agent           |
| `agents.<name>.<profile>` | a model and effort for one agent              |

Nothing else. Capabilities, constraints, dispatch lists, profiles, and gates stay committed, because a local change to
them would grant on one machine what review refused.

For each agent and profile, the first of these wins: the agent's entry, the local tier, the committed tier, then no
pinned model. A binding replaces the committed model and effort together.

```yaml
agent_tiers:
  fast:
    claude: { model: example-small, effort: low }
agents:
  swe-developer:
    tier: plan
```

## The Example

Track one example with made-up model names for every profile a person may override. Keep it valid: every tier, profile,
agent, and effort it names must exist, and the adapter validator fails otherwise. A person copies it to the local name
and edits the copy.

## Never Committed

Ignore the local file, and list it in the staged-path guard, because an ignore entry does not stop a forced add. The
guard judges every path in the Git index, so it refuses a forced add before the commit, and in the pull-request gate a
file that was committed anyway.

## Reading the File

Only adapter generation reads it. A linked worktree without its own file reads the primary checkout's, so one file
serves every worktree. The tool refuses a primary file that another user owns or that its group or others may write; run
`chmod go-w` on it once. An unknown key, tier, profile, agent, or effort stops generation before any write, naming the
key and never the value.

A tool with its own ignored local file, such as a resource policy, follows the same shape: a tracked example, an ignore
entry, and no secret.

## Scope

This covers personal choices about shared harness tooling. Machine facts belong to
[Local Agent Context](local-agent-context.md), secrets and run-time keys to the homes [Value Homes](value-homes.md)
names, and a person's user-global harness settings stay outside the repository.

## Principles

This convention implements [Explicit Over Implicit][catalog-explicit-over-implicit], because a personal choice is
written in one named place, and [Fail Closed](../../principles/fail-closed.md), because an invalid override writes
nothing.

## Enforcement

The staged-path guard refuses a local file that the Git index holds. The adapter validator refuses a tracked override or
context file that the configuration declares, and a missing or invalid example. That an override is not used to work
around policy is held by its closed key set.

[catalog-explicit-over-implicit]:
  https://github.com/wahidyankf/ose-rules/blob/3fc68b4ccc2b0a4920e5a3b0ea8c794ad9d80b7f/repo-governance/principles/explicit-over-implicit.md
