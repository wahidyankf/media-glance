---
description: >-
  Keeps one machine's facts (where other projects and notes are, and which other machines may take work) in an ignored,
  validated file that agents read through a listing command and never publish.
when_to_use: >-
  Use when a task needs another repository, a notes folder, or another machine, or when adding an entry to this
  machine's agent context.
---

# Local Agent Context

Facts about one machine that an agent needs live in an ignored agent context file at the repository root. The agent
reads them through the repository's context listing command instead of guessing a path or a host name, and no tracked
file names them.

The recommended adapter is RHINO's `context` group, usually naming `agent-context.local.yml` and
`agent-context.local.example.yml`, read with `./rhino context list`.

## What It Holds

| Key             | Holds                                                                                  |
| --------------- | -------------------------------------------------------------------------------------- |
| `projects_root` | optional: where this machine keeps projects                                            |
| `contexts`      | places: `name`, `when_to_use`, `path`, `access`, and optional `notes`, `hosts`         |
| `machines`      | dispatch targets: `name`, `when_to_use`, `ssh`, `path`, and optional `notes`, `hosts`, |
|                 | `hostname`                                                                             |

- `when_to_use` bounds when an entry may be used, and `access` says whether it may be written.
- `ssh` is an alias that the machine's own SSH configuration resolves, never an address.
- `hosts` limits an entry to named machines, so one synchronized file can serve several.
- Give each machine entry its `hostname`. The entry matching this machine is reported as `self` and is not a target.

## Requirements

1. When a task needs another place or machine, read the listing first, through
   [Use Local Context](../../workflows/maintenance/use-local-context.md).
2. `context: none` means this machine declares nothing: ask, or do without. Never substitute a guess.
3. Obey each entry's `when_to_use` and `access`.
4. Do not open the file directly. The listing is validated and filtered for this machine.
5. Never commit the file, and never copy a value from it or from the listing into a commit, pull request, issue, log, or
   other published text.
6. [Remote Dispatch](../../development/workflow/remote-dispatch.md) takes its targets only from the listing's
   `machines`.

## The Example

Track one example in which every name, path, and host is made up. The adapter validator checks it where the repository
also declares a local override, and `context list --example` shows it. A person copies it, edits the copy, and keeps it
writable by its owner only. A linked worktree without its own file reads the primary checkout's.

## Scope

This covers what an agent needs to know about a machine. It holds no secret, no run-time setting a program reads, and no
rule: a rule that only one machine knows binds nobody else. [Value Homes](value-homes.md) chooses among the homes.

## Principles

This convention implements [Explicit Over Implicit][catalog-explicit-over-implicit], because an agent acts on a declared
fact rather than a guess, and [Consumer Independence][catalog-consumer-independence], because the rules stay portable
while each machine supplies its own facts.

## Enforcement

The staged-path guard and the adapter validator refuse a staged or tracked context file, and the listing refuses an
invalid one. Reading the listing before guessing, obeying an entry, and keeping its values unpublished are unenforced by
decision: they depend on what a task needs and what a text means, which review judges.

[catalog-explicit-over-implicit]:
  https://github.com/wahidyankf/ose-rules/blob/3fc68b4ccc2b0a4920e5a3b0ea8c794ad9d80b7f/repo-governance/principles/explicit-over-implicit.md
[catalog-consumer-independence]:
  https://github.com/wahidyankf/ose-rules/blob/3fc68b4ccc2b0a4920e5a3b0ea8c794ad9d80b7f/repo-governance/principles/consumer-independence.md
