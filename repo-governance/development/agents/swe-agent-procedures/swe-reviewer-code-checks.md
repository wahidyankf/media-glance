---
description: >-
  Holds the six code checks of the swe-reviewer agent, moved verbatim from its definition so the definition fits its
  word budget.
when_to_use: >-
  Use when swe-reviewer audits code and its definition points here.
---

# SWE Reviewer Code Checks

Moved verbatim from [swe-reviewer](../../../../agents/swe-reviewer.md), which links each section here, per
[Document Word Budget](../../../conventions/structure/document-word-budget.md).

## Code

1. **Placement and failure handling.** [Hexagonal Architecture](../../quality/architecture/hexagonal-architecture.md)
   and [Functional Core, Imperative Shell](../../quality/architecture/functional-core-imperative-shell.md), with error
   fates, logging, and input validation judged as
   [Developing Applications](../../../../.agents/skills/developing-applications/SKILL.md) teaches, and types per [Type
   and Boundary Safety][catalog-type-and-boundary-safety].
2. **Clarity and cost.** [Code Clarity](../../quality/code/code-clarity.md), [Code as
   Liability][catalog-code-as-liability], [Dependency Selection](../../quality/code/dependency-selection.md), and [Shell
   Scripts][catalog-shell-scripts] for any script in scope.
3. **Stack rules** from the stacks the project lists, read from the repository's local copies as
   [Stack Packs](../../../conventions/structure/stack-packs.md) resolves them. A stack with no recorded standard gets no
   stack rule, and the missing decision is reported.
4. **Test design.** Each test sits at its layer, per the test-boundary standard below; doubles follow [Test
   Doubles][catalog-test-doubles], data follows [Test Data Isolation](../../quality/testing/test-data-isolation.md), any
   git fixture follows [Git Fixture Isolation][catalog-git-fixture-isolation], and a coverage number measures only what
   [Meaningful Coverage][catalog-meaningful-coverage] allows.
5. **Test-first evidence.** New or changed behaviour has a test, and the records [Cycle and
   Evidence][catalog-001-cycle-and-evidence] requires exist wherever the work kept them. Behaviour shipped with no test
   is a finding.
6. **Regression tests.** Each bug fix carries the test [Regression Tests][catalog-003-regression-tests] requires.

[catalog-type-and-boundary-safety]:
  https://github.com/wahidyankf/ose-rules/blob/3fc68b4ccc2b0a4920e5a3b0ea8c794ad9d80b7f/repo-governance/development/quality/code/type-and-boundary-safety.md
[catalog-code-as-liability]:
  https://github.com/wahidyankf/ose-rules/blob/3fc68b4ccc2b0a4920e5a3b0ea8c794ad9d80b7f/repo-governance/development/quality/code/code-as-liability.md
[catalog-shell-scripts]:
  https://github.com/wahidyankf/ose-rules/blob/3fc68b4ccc2b0a4920e5a3b0ea8c794ad9d80b7f/repo-governance/development/quality/code/shell-scripts.md
[catalog-test-doubles]:
  https://github.com/wahidyankf/ose-rules/blob/3fc68b4ccc2b0a4920e5a3b0ea8c794ad9d80b7f/repo-governance/development/quality/testing/test-doubles.md
[catalog-git-fixture-isolation]:
  https://github.com/wahidyankf/ose-rules/blob/3fc68b4ccc2b0a4920e5a3b0ea8c794ad9d80b7f/repo-governance/development/quality/testing/git-fixture-isolation.md
[catalog-meaningful-coverage]:
  https://github.com/wahidyankf/ose-rules/blob/3fc68b4ccc2b0a4920e5a3b0ea8c794ad9d80b7f/repo-governance/development/quality/testing/meaningful-coverage.md
[catalog-001-cycle-and-evidence]:
  https://github.com/wahidyankf/ose-rules/blob/3fc68b4ccc2b0a4920e5a3b0ea8c794ad9d80b7f/repo-governance/development/quality/testing/test-driven-development/001-cycle-and-evidence.md
[catalog-003-regression-tests]:
  https://github.com/wahidyankf/ose-rules/blob/3fc68b4ccc2b0a4920e5a3b0ea8c794ad9d80b7f/repo-governance/development/quality/testing/test-driven-development/003-regression-tests.md
