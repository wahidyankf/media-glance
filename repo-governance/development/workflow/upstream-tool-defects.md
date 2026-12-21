---
description: >-
  Handles a misbehaving pinned upstream tool: watch every use, check for an existing report, report the defect to the
  tool's owner, and change nothing at the owner without authorization.
when_to_use: >-
  Use when a pinned command-line tool, library, or service the repository consumes behaves unexpectedly, or when
  recording which consumed tools this standard covers.
---

# Upstream Tool Defects

A maturing pinned tool fails in ways its tests have not met, often seen first by a consumer; a defect silently worked
around costs the next consumer the same again. This standard turns each sighting into a record at the owner, and a
blocking one into a fix there.

## Scope

It covers tools the repository consumes as pinned releases from an upstream it can contribute to. A tool the repository
cannot change is reported through its project's own channel per [Bug Reports][catalog-bug-reports].

## Watch While Using

Every use is a check. A defect contradicts the tool's documentation, its own output, or its stated contract: a wrong
exit status, a misleading message, a crash, a silent no-op, a documented option that does nothing. A peculiarity — not
wrong, but surprising to a careful user — counts too, since the next user is surprised the same way; its fix may be
documentation.

## On a Sighting

1. **Reproduce** on the pinned version, then on the owner's latest trunk where that needs no change there. A defect
   already fixed there needs a repin, not a repair.
2. **Check for duplicates** in the owning repository, per Bug Reports, reading only.
3. **When a match exists,** link it from the current work and continue on a workaround.
4. **When no match exists,** draft the report and give it to this repository's owner. Continue on a workaround.
5. **When the defect blocks the work in hand and no workaround exists,** stop that work and report the blocker.

Filing a report or issue, writing in another repository, landing a change there, releasing a fix, and repinning each
need the owner's authorization for that one operation.

A workaround is any route to the current work's outcome that does not edit the tool or its pin: another option or
command, a documented manual step, or a reliably succeeding retry. Record it beside the link or brief for the next
consumer.

A security defect skips every public step, going through the owner's private security channel.

## Relationship to Root Cause Orientation

This applies [Root Cause Orientation](../../principles/root-cause-orientation.md)'s "fix it at its cause" across a
repository boundary, and its "report it to its owner" to a defect that does not block. The cause, and so the fix, lives
in the owner; the consumer never carries a local patch or vendored copy. The work that found it continues on a
workaround rather than absorbing the fix, staying reviewable.

## Adopter Decision

This repository records no standing request: adopting this standard authorizes nothing by itself.

[catalog-bug-reports]:
  https://github.com/wahidyankf/ose-rules/blob/3fc68b4ccc2b0a4920e5a3b0ea8c794ad9d80b7f/repo-governance/conventions/writing/bug-reports.md
