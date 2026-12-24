---
name: ui-web-quality-gate
description: >-
  Judges a running web user interface against its design, accessibility, and behaviour specifications in at most three
  bounded cycles, and returns one advisory verdict.
when_to_use: >-
  Use when a delivery ships or changes a reachable web user interface, before its change is merged.
---

# UI Web Quality Gate

This gate follows the [Quality Gate Contract](../../development/workflow/quality-gate-contract.md): a read-only checker,
a frozen ledger, one separate writer, at most three cycles, and an advisory verdict. This file states only what is
specific to a running web user interface. An HTTP interface has its own gate,
[API HTTP Quality Gate](api-http-quality-gate.md).

## Entry

The gate starts only on an explicit request that names it. No workflow calls it. The interface must be reachable, its
specification must resolve, and every interaction in scope must be safe to run against the target's data, per
[Test Data Isolation](../../development/quality/testing/test-data-isolation.md).

## Inputs

| Input        | Type    | Values                                                       | Default  |
| ------------ | ------- | ------------------------------------------------------------ | -------- |
| `subject`    | string  | The running address or component set, with its specification | required |
| `mode`       | enum    | `lax`, `normal`, `strict`, `all`                             | `normal` |
| `max-cycles` | integer | 1, 2, or 3                                                   | 3        |

A subject whose specification does not resolve counts as missing. Any other `max-cycles` value, or a missing subject,
refuses to start.

## Deterministic Boundary

The judge reports none of these properties. The entry and exit checks run their owners instead.

| Property                                     | Owned by                            | This catalog runs |
| -------------------------------------------- | ----------------------------------- | ----------------- |
| Component behaviour the tests pin            | the unit and component test suites  | none              |
| Scripted journeys pass in a browser          | the end-to-end browser suite        | none              |
| Automatable accessibility rules              | the accessibility scanner           | none              |
| Types, lint, and formatting of the UI source | the type checker, linter, formatter | none              |

The catalog ships no web interface, so its column is empty. An adopting repository fills it with the tools its declared
gate runs. A property no tool of its own owns leaves the table and becomes judgeable.

## Cycle

Each cycle is one full audit by the judge, `swe-web-tester` under its `spec` charter, and one repair by [UI Web
Propagation][catalog-ui-web-propagation], run by `swe-developer` in its Apply Findings mode, per [Sequence and
Termination][catalog-002-sequence-and-termination]. The judge may read findings other passes recorded on the same build,
and judges, through the interface's components and interactions:

- behaviour against the specification's scenarios, including empty, error, and loading states;
- fidelity to the adopted design rules and design system;
- accessibility that no scanner settles: focus order, keyboard paths, names that make sense, and meaning carried by more
  than colour; and
- usability: whether a first-time user can finish each specified task without guessing.

A tester rating on another severity scale maps severity, never priority, onto the criticality levels.

How the writer repairs and verifies each row, with a reproducing test and a redeploy, is in [UI Web
Propagation][catalog-ui-web-propagation].

## Termination

The contract's [termination table][catalog-002-sequence-and-termination-termination] applies unchanged. This gate adds
no row.

## Verdict

| Verdict              | The caller                                                                          |
| -------------------- | ----------------------------------------------------------------------------------- |
| `PASS`               | records the verdict and continues                                                   |
| `PASS_WITH_FINDINGS` | records the verdict and the open non-blocking rows, and continues                   |
| `FAIL`               | gives each open blocking row an owner (idea brief, plan item, or issue), continues  |
| `BLOCKED`            | records the cause (tooling, input-changed, or unavailable), then acts as for `FAIL` |

No verdict stops the caller. Merge readiness stays with the repository's deterministic gates, and each merge needs the
owner's authorization for that pull request.

## Ledger

`local-tmp/quality/ui-web/<subject-slug>__<YYYYMMDDTHHMMZ>.md`, with the columns and closing verdict block in
[the contract](../../development/workflow/quality-gate-contract/003-verdicts-ledger-and-relations.md#ledger). Each row
keeps its reproduction steps. It is never committed.

## Example Usage

```text
Run ui-web-quality-gate on the staging address and its checkout specification.
```

## Related Workflows

- [Exploratory and Usability Review](exploratory-usability-review.md) explores a running application for what no
  specification states.
- [API HTTP Quality Gate](api-http-quality-gate.md) judges the HTTP interface behind it.

[catalog-ui-web-propagation]:
  https://github.com/wahidyankf/ose-rules/blob/3fc68b4ccc2b0a4920e5a3b0ea8c794ad9d80b7f/repo-governance/workflows/quality/ui-web-propagation.md
[catalog-002-sequence-and-termination]:
  https://github.com/wahidyankf/ose-rules/blob/3fc68b4ccc2b0a4920e5a3b0ea8c794ad9d80b7f/repo-governance/development/workflow/quality-gate-contract/002-sequence-and-termination.md
[catalog-002-sequence-and-termination-termination]:
  https://github.com/wahidyankf/ose-rules/blob/3fc68b4ccc2b0a4920e5a3b0ea8c794ad9d80b7f/repo-governance/development/workflow/quality-gate-contract/002-sequence-and-termination.md#termination
