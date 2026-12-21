---
description: >-
  Rates every validation finding on two independent scales, criticality for how much it matters and confidence for how
  certain its fix is, and combines them into one order of work.
when_to_use: >-
  Use when a checker reports findings, when a fixer or repair pass decides which findings to apply, or when deciding
  whether a finding blocks completion.
---

# Finding Criticality and Confidence

A finding answers two questions that are easy to run together. Criticality asks how much the problem matters. Confidence
asks how certain the one applying a fix is that the finding is real and the fix is safe. A critical finding can be
doubtful and a trivial one certain, so the two are rated separately and combined only to decide order.

This standard implements [Explicit Over Implicit][catalog-explicit-over-implicit], [Evidence Over
Assertion][catalog-evidence-over-assertion], and [Automation Over Manual][catalog-automation-over-manual].

## Who Rates What

| Scale       | Rated by                                               | Values                              |
| ----------- | ------------------------------------------------------ | ----------------------------------- |
| criticality | the checker that reports the finding                   | `CRITICAL`, `HIGH`, `MEDIUM`, `LOW` |
| confidence  | whoever applies findings, after re-validating each one | `HIGH`, `MEDIUM`, `FALSE_POSITIVE`  |

The checker cannot rate confidence. It cannot know whether the file has changed since it looked, or whether a reading it
was sure of turns out ambiguous in context; only a fresh look at the current state can tell.

## Shared Scales Make Findings Comparable

When every checker uses the same four levels, findings from a link checker and from an accessibility review can be
merged, sorted, and gated by one rule. A private scale per checker forces every consumer to translate, and translations
disagree.

## Modules

1. [Criticality Levels](finding-criticality-and-confidence/001-criticality-levels.md)
2. [Confidence and Re-Validation][catalog-002-confidence-and-revalidation]
3. [Priority and Reporting](finding-criticality-and-confidence/003-priority-and-reporting.md)

[catalog-explicit-over-implicit]:
  https://github.com/wahidyankf/ose-rules/blob/3fc68b4ccc2b0a4920e5a3b0ea8c794ad9d80b7f/repo-governance/principles/explicit-over-implicit.md
[catalog-evidence-over-assertion]:
  https://github.com/wahidyankf/ose-rules/blob/3fc68b4ccc2b0a4920e5a3b0ea8c794ad9d80b7f/repo-governance/principles/evidence-over-assertion.md
[catalog-automation-over-manual]:
  https://github.com/wahidyankf/ose-rules/blob/3fc68b4ccc2b0a4920e5a3b0ea8c794ad9d80b7f/repo-governance/principles/automation-over-manual.md
[catalog-002-confidence-and-revalidation]:
  https://github.com/wahidyankf/ose-rules/blob/3fc68b4ccc2b0a4920e5a3b0ea8c794ad9d80b7f/repo-governance/development/quality/evidence/finding-criticality-and-confidence/002-confidence-and-revalidation.md
