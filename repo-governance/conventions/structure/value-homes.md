---
description: >-
  Gives every configurable value exactly one home (committed configuration, an ignored machine-local file, or the
  environment), chosen by who decides the value and who may read it.
when_to_use: >-
  Use when adding a setting, a path, a host, a model choice, or a credential, or when a value that differs between
  machines or people appears in a tracked file.
---

# Value Homes

Every configurable value has exactly one home. Choose it by who decides the value and who may read it, never by which
file is closest to hand. A value in the wrong home either imposes one person's choice on everyone, publishes a machine's
details, or hides a repository rule where review cannot see it.

## The Homes

- Value: a rule, a gate, a permission, or a default everyone shares
  - Home: committed repository configuration
  - In history: yes
- Value: one person's choice of how a shared tool runs, such as an agent's model
  - Home: the local override
  - In history: never
- Value: a fact about one machine that an agent needs, such as where projects sit
  - Home: the local agent context
  - In history: never
- Value: the capacity one machine can spare to a tool
  - Home: that tool's own ignored local file
  - In history: never
- Value: a value a program reads at run time, and every secret
  - Home: the environment, or a real secret store
  - In history: never

[Local Configuration](local-configuration.md) owns the override, and [Local Agent Context](local-agent-context.md) the
context. [Environment Variable Contract][c1] owns run-time keys, and
[No Secrets in Tracked Files](../security/no-secrets-in-tracked-files.md) owns credentials.

## Choosing a Home

Take the first answer that fits:

1. **Does it grant access to anything?** It is a secret. It goes to the environment or a secret store, never into a
   local file of this convention, even though that file is ignored.
2. **Would another contributor be wrong not to share it?** It is policy, and it is committed.
3. **Does a program the repository ships read it at run time?** It is an environment key. This repository tracks no
   environment template, so the application's code and documents name it.
4. **Is it how this person wants a shared tool to behave?** It goes in the local override.
5. **Is it about this machine, or what this machine can reach?** It goes in the local agent context, or in the local
   file of the tool that consumes it.

Correct: the repository commits that an agent has the `plan` tier, and one person binds that tier to another model in
the local override. Incorrect: that person edits the committed tier, or a host name is committed into a procedure.

## Rules Every Local File Meets

- Git ignores it, a staged copy is refused, and no force makes it publishable.
- Only an example with made-up values is tracked, and it stays valid.
- It never loosens policy: no local value grants a capability, removes a restriction, or skips a gate.
- It holds no secret.
- Its values are never copied into a commit, pull request, issue, log, or other durable text.

## Scope

This covers values that configure work in a repository. It excludes product data, test fixtures that are synthetic by
construction, and a person's global tool configuration outside any checkout.

## Principles

This convention implements [One Source Per Fact][c2], because each value has one home, and [Explicit Over Implicit][c3],
because where a value lives says who decides it.

## Enforcement

A staged-path guard and the adapter validator refuse a staged or tracked local file where the repository declares them.
Choosing the home is unenforced by decision: it depends on what a value means, which review judges.

[c1]:
  https://github.com/wahidyankf/ose-rules/blob/3fc68b4ccc2b0a4920e5a3b0ea8c794ad9d80b7f/repo-governance/conventions/security/environment-variable-contract.md
[c2]:
  https://github.com/wahidyankf/ose-rules/blob/3fc68b4ccc2b0a4920e5a3b0ea8c794ad9d80b7f/repo-governance/principles/one-source-per-fact.md
[c3]:
  https://github.com/wahidyankf/ose-rules/blob/3fc68b4ccc2b0a4920e5a3b0ea8c794ad9d80b7f/repo-governance/principles/explicit-over-implicit.md
