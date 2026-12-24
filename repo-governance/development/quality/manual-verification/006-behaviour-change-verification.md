---
description: >-
  Requires a real-browser check of every changed browser-rendered interface and a direct request to every API operation
  a behaviour change exercises, with a trigger table, a browser checklist, and tool-selection rules.
when_to_use: >-
  Use after implementing a change that alters what a user sees or what an API caller receives, before the change is
  reported complete.
---

# Behaviour Change Verification

Automated tests confirm what they were written to confirm. After a behaviour change, someone also exercises the running
system the way its users will, because the defects that survive a green suite are the ones nobody thought to encode.

This module makes the check mandatory when a change alters behaviour. It narrows nothing in [Verification Layers][c1]: a
change with no interface or API surface still marks those layers inapplicable and states why.

## When It Applies

- Change: new page, view, or component
  - Real-browser check: required
  - Direct API request: required for every operation it exercises
- Change: interface defect fix
  - Real-browser check: required
  - Direct API request: required for every operation the fix exercises
- Change: new API operation
  - Real-browser check: required if an interface uses it
  - Direct API request: required
- Change: changed API behaviour
  - Real-browser check: required if an interface shows it
  - Direct API request: required
- Change: change spanning interface and API
  - Real-browser check: required
  - Direct API request: required
- Change: styling-only change
  - Real-browser check: required
  - Direct API request: not applicable, with the reason
- Change: internal refactor with no behaviour change
  - Real-browser check: not applicable, with the reason
  - Direct API request: not applicable, with the reason
- Change: documentation-only change
  - Real-browser check: not applicable, with the reason
  - Direct API request: not applicable, with the reason

## Interfaces Outside a Browser

The real-browser column, the checklist, and the tool rules below govern interfaces a browser renders. For a desktop,
native mobile, terminal, or other interface, the adopter records how the check drives the real built runtime its users
meet:

- Option: the installed build on a real device or host
  - Gains: observes exactly what users meet
  - Costs: needs a device or host for each supported platform
- Option: the real build in an emulator or simulator
  - Gains: repeatable, and reaches platforms nobody has at hand
  - Costs: can differ from real hardware in rendering, input, and performance

The same trigger rows decide when such an interface is checked, with the recorded option taking the place of the
real-browser check.

## Browser Checklist

For a browser-rendered interface, in a real browser at the exact served origin, confirm that:

- the page renders with its intended content and layout;
- every changed interaction works, including its error and empty states;
- the console reports no errors;
- every network request the page makes succeeds, or fails only as designed;
- the visual result matches the intended design;
- each supported locale renders correctly;
- each declared viewport class renders correctly;
- every scrollable region reaches its newest content with its persistent controls visible;
- text that is present is also legible, checked by computed size or bounding box, because an element can exist in the
  document while clipped, hidden, or zero-sized; and
- [layout invariants][c2] (touch targets, overflow, short-viewport scroll budget) pass deterministic geometry tests;
  manual inspection alone does not.

Captures kept as evidence carry text alternatives and follow
[Evidence Safety and Accessibility](005-evidence-safety.md).

## Choosing the Browser Tool

Before verifying, find a browser-driving integration and confirm it responds. Record the tool used, any fallback, and
any capability it lacks, such as viewport emulation or network inspection.

While a live browser can be driven, reading source, fetching HTML, or inspecting HTTP responses does not count as
browser verification: none of them runs scripts, applies styles, or lays out the page the way a user's browser does.
When no browser can be driven at all, record that the check could not run and why; never record it as passed.

## API Requests

Every affected API operation receives a direct request against the exact served origin, recorded as
[API Testing](../testing/api-testing.md) sets out.

## What Does Not Substitute

Reading the code, inferring styles from source, passing tests, and design files are supporting evidence. None of them
replaces observing the running system.

## Supplements, Never Replaces

This check never replaces required automated proof and never excuses a failed gate. A behaviour that works by hand while
its test fails is a failing change, handled under [Quality Gate Results][c3].

[c1]:
  https://github.com/wahidyankf/ose-rules/blob/3fc68b4ccc2b0a4920e5a3b0ea8c794ad9d80b7f/repo-governance/development/quality/manual-verification/002-verification-layers.md
[c2]:
  https://github.com/wahidyankf/ose-rules/blob/3fc68b4ccc2b0a4920e5a3b0ea8c794ad9d80b7f/repo-governance/development/quality/testing/end-to-end-testing/001-layout-invariants.md
[c3]:
  https://github.com/wahidyankf/ose-rules/blob/3fc68b4ccc2b0a4920e5a3b0ea8c794ad9d80b7f/repo-governance/development/quality/manual-verification/001-quality-gate-results.md
