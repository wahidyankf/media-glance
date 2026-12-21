---
name: use-local-context
description: >-
  Reads this machine's agent context through the listing command before a task touches another repository, notes
  location, or machine, and stops rather than guesses when nothing usable is declared.
when_to_use: >-
  Use when a task needs a path outside the checkout, another repository's checkout, a notes folder, or another machine.
---

# Use Local Context

## Entry

A task needs a place or a machine that the checkout does not contain.

- `need` (`string`, required): what the task needs, and whether it must write there.

## Sequence

1. **Read the listing.** Run `./rhino context list`, or the repository's declared equivalent. Never open the context
   file directly.
2. **Stop on a refusal.** A non-zero exit means the file is invalid. Report the file, entry, and field the message
   names, and neither open nor repair the file unasked. `context: none` means nothing is declared: ask the user, or do
   the task without it.
3. **Choose by purpose.** Take an entry only when its `when_to_use` covers the need. Names and paths alone justify
   nothing. The machine reported as `self` is this one.
4. **Honour access.** Never write to a path whose `access` is `read_only`. A listed place still follows its own
   repository's rules.
5. **Hand dispatch to its rule.** Sending work to a listed machine continues under
   [Remote Dispatch](../../development/workflow/remote-dispatch.md).
6. **Keep the values private.** Report what was done without copying a listed name, path, host, or note into a commit,
   pull request, issue, log, or other published text.

## Exit

- `outcome` (`enum`: `used`, `none`, `refused`): an entry was used under its limits; nothing declared covers the need;
  or the listing refused the file. The run writes nothing to the context file.

## Example Usage

```text
Run use-local-context with need "read the notes folder about release steps".
```

## Related Workflows

- Clean-up removes only what the task itself created, on this machine or a target, and never by force.

[Local Agent Context](../../conventions/structure/local-agent-context.md) owns what the file holds. This workflow
implements [Evidence Over Assertion][catalog-evidence-over-assertion] and
[Fail Closed](../../principles/fail-closed.md).

[catalog-evidence-over-assertion]:
  https://github.com/wahidyankf/ose-rules/blob/3fc68b4ccc2b0a4920e5a3b0ea8c794ad9d80b7f/repo-governance/principles/evidence-over-assertion.md
