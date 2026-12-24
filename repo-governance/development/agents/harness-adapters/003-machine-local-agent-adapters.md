---
description: >-
  Requires agent adapters to be generated on each machine and ignored, guarded against a forced add, and absent-safe for
  everything that reads them, with the order of an existing repository's move.
when_to_use: >-
  Use when moving a repository's agent adapters out of history, when adding a harness profile, or when a check, link, or
  tool configuration depends on an agent adapter.
---

# Machine-Local Agent Adapters

Agent adapters are machine-local, as the [entrypoint](../harness-adapters.md#committed-and-machine-local-adapters)
states. Instruction and skill adapters stay committed, because they carry no personal choice and a harness must find
them in a fresh clone.

## What the Repository Declares

1. **The switch.** The configuration declares every agent-adapter family machine-local and names the override and its
   tracked example. RHINO's key is `harness.machine-local`, from release v0.20.0; older releases refuse it, so the pin
   moves in the same change.
2. **Overridable profiles.** Each profile a person may bind names its model field and, where the harness has one, its
   effort field or suffix and the efforts allowed.
3. **Honest gaps.** A profile that cannot give a grant, denial, or constraint declares it unsupported. The agents that
   need it are not rendered for that profile, and each run names them. An unsupported item is never claimed as
   supported. [Read-only](../harness-adapters.md#read-only) is the stated exception here: some profiles declare it and
   do not enforce it.
4. **Ignore entries** for every agent-adapter folder, the generator's transaction folders, and the local files. Never
   ignore a folder that also holds canonical sources.
5. **A staged-path guard** over the same paths, before a commit and in the pull-request gate. It judges every path in
   the Git index, per [Surface Placement][catalog-002-surface-placement-c6-what-each-surface-holds]: a pull-request
   checkout stages nothing.

## What Must Tolerate Absence

A fresh clone and a CI runner hold no agent adapter. Everything that reads one must cope:

- a tool configuration that registers agent files tolerates a missing file;
- no document links into a generated folder;
- a test that needs adapters generates them in a disposable copy first; and
- a formatter or linter ignores the folders, so local files never fail a gate.

Generation changes an existing file only when its own record lists it. A person's own file at an adapter path stops the
run with its name instead of being overwritten. An edit to a recorded adapter is lost at the next generation.

## Moving an Existing Repository

Change the pin, the configuration, the ignore entries, and the examples, and remove the adapters from the index with
`git rm -r --cached`, all in one commit. Then run `./rhino harness adapters generate`. The first pull past that commit
**deletes** the formerly tracked adapters from every other clone, so each runs generation again; the
[generation hooks](004-adapter-generation-hooks.md) do it where they are installed.

## Observations

Followed: a fresh clone passes every gate, generation leaves `git status` clean, an override changes the generated
adapter and nothing becomes tracked, and a forced add of a local file or adapter is refused. Violated: an agent adapter
appears in a diff, or a gate fails only where no adapter was generated.

## Enforcement

The adapter validator refuses a tracked adapter, a tracked override or context file that the configuration declares, and
an invalid example. The staged-path guard refuses any forbidden path the Git index holds, staged or already committed.
Tolerating absence is held by running the gates from a fresh clone.

[catalog-002-surface-placement-c6-what-each-surface-holds]:
  https://github.com/wahidyankf/ose-rules/blob/3fc68b4ccc2b0a4920e5a3b0ea8c794ad9d80b7f/repo-governance/development/quality/checks/test-and-gate-contract/002-surface-placement.md#c6-what-each-surface-holds
