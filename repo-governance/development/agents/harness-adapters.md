---
description: >-
  Requires every harness-specific agent or skill file to be generated from one canonical artifact and declared profile,
  never authored, with every unenforced restriction stated and no competing instruction source.
when_to_use: >-
  Use when adding support for a harness, when a harness-specific file appears to have been edited directly, when a
  second instruction file appears, or when editing a harness's project configuration.
---

# Harness Adapters

Canonical artifacts live in one place and are the only ones a person edits. A harness that needs another path or format
gets a **generated** adapter. The configuration declares the canonical field mapping, requirements, and exactly the
profiles the repository supports; it never copies a body into the profile.

## The Rule

An adapter holds no authored body. Everything in it is derived: the body from the canonical artifact, the harness-shaped
metadata from the canonical metadata, by a mapping the generator owns.

Copying a skill body into a harness directory appears to work, then silently goes stale. A profile is a rendering
contract, not a second source: it selects native paths, metadata, permissions, routes, and any explicit tier mapping.

## What a Profile Translates

| Canonical      | Becomes                                               |
| -------------- | ----------------------------------------------------- |
| body           | the body, unchanged                                   |
| `name`         | whatever the harness calls an identifier              |
| `capabilities` | the harness's tool or permission names                |
| `tier`         | a model and effort, only where that profile maps both |
| `constraints`  | the restriction the profile renders, if any           |

A requirement a profile does not declare supported is a hard failure before any write, and is never replaced by a
broader permission. Where a profile declares a grant unsupported, the agents that need it are not rendered for it.
Failing loudly here matters because the silent alternative grants more than was declared.

[Read-only](#read-only) is the exception: a profile may declare it supported and render no restriction.

An agent's `dispatches` list is the only subagent grant. A profile never translates a capability into an unscoped spawn
permission, and where a harness can deny spawning, an agent without the list is denied it.

## Read-Only

Every profile here declares the `read-only` constraint supported, so the constraint never keeps an agent from a profile,
but only two profiles' adapters restrict anything:

- claude and commandcode: the adapter withholds or denies the file editing tools. An agent that declares `shell` keeps
  it, so a shell command can still write.
- codex, opencode, muse, and pi: the adapter carries no restriction. Read-only is an instruction in the agent body only,
  and is not enforced.

Treat a read-only agent's output on the last four as coming from an agent that could have changed files, and check the
working tree when that matters.

## Empty Is a Valid Mapping

A tier declared with an empty mapping, or a profile that maps no tier, means the renderer pins no model or effort, and
the harness applies its own inheritance. A profile may name the fields an empty tier renders where its harness inherits
only on an explicit value. A tier left undeclared in a profile that maps tiers is refused, per
[Portable Tiers](../../conventions/structure/artifact-metadata/003-portable-tiers.md).

An empty mapping is a designed choice rather than a gap. Emitting a default the repository did not choose replaces the
harness's current behaviour with a guess frozen at generation time.

## Committed and Machine-Local Adapters

Each adapter family, then where it lives:

- instruction adapters: committed
- skill adapters: committed
- agent adapters, with their catalog and provenance: generated on each machine, ignored, never committed

An agent adapter carries a model and effort, which each person may choose through the
[local override](../../conventions/structure/local-configuration.md). A committed one would impose one machine's choice
on everyone and change whenever a tool resolves a newer model.
[Machine-Local Agent Adapters](harness-adapters/003-machine-local-agent-adapters.md) states what that requires.

## Generation and Validation Are Separate

`harness adapters generate` renders the declared profile families, catalogs, and provenance from canonical input.
`harness adapters validate` is read-only. For committed families it rejects missing, stale, handwritten, or semantically
lossy output, so an adapter edit becomes a diff rather than a surprise. For machine-local families it refuses a tracked
adapter or local file and an invalid example, and reports no missing or stale adapter: generation is what keeps them
current. Regenerating unchanged input is byte-identical.

## Adapters Are Not Canonical Input

Nothing reads an adapter to learn about the artifact — not another renderer, validator, or author. An adapter is output,
and treating it as source creates two authorities.

## Modules

The instruction body, harness configuration and discovery, machine-local agent adapters, their generation hooks, and the
Pi policy extension are held in ordered modules:

1. [Instruction Body and Vendor Notes][c1]
2. [Configuration and Discovery][c2], including [session-coordinated profiles][c3]
3. [Machine-Local Agent Adapters](harness-adapters/003-machine-local-agent-adapters.md)
4. [Adapter Generation Hooks](harness-adapters/004-adapter-generation-hooks.md)
5. [Pi Policy Extension](harness-adapters/005-pi-policy-extension.md)
6. [Adopting Local Customization][c4]

[c1]:
  https://github.com/wahidyankf/ose-rules/blob/3fc68b4ccc2b0a4920e5a3b0ea8c794ad9d80b7f/repo-governance/development/agents/harness-adapters/001-instruction-body-and-vendor-notes.md
[c2]:
  https://github.com/wahidyankf/ose-rules/blob/3fc68b4ccc2b0a4920e5a3b0ea8c794ad9d80b7f/repo-governance/development/agents/harness-adapters/002-configuration-and-discovery.md
[c3]:
  https://github.com/wahidyankf/ose-rules/blob/3fc68b4ccc2b0a4920e5a3b0ea8c794ad9d80b7f/repo-governance/development/agents/harness-adapters/002-configuration-and-discovery.md#session-coordinated-profiles
[c4]:
  https://github.com/wahidyankf/ose-rules/blob/3fc68b4ccc2b0a4920e5a3b0ea8c794ad9d80b7f/repo-governance/development/agents/harness-adapters/006-adopting-local-customization.md
