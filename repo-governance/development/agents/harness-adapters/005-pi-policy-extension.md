---
description: >-
  States what the Pi extension that guards secret and environment files allows and refuses, and what Pi does not do for
  this repository.
when_to_use: >-
  Use when changing a Pi extension or the policy endpoint, or when a Pi tool call is refused.
---

# Pi Policy Extension

[agent-policy.js](../../../../.pi/extensions/agent-policy.js) passes every Pi model tool call to
[pi-guard.mjs](../../../../scripts/pi-guard.mjs), which asks
[the policy endpoint](../../../../scripts/agent-policy-hook.sh) that the Muse hook also uses. It adds no second policy:
what is protected is decided in the endpoint. This repository tracks no compute guard, so only paths are judged. These
observations were made against Pi 1.4.0; verify them again before relying on a newer release.

## What It Refuses

- An `.env` file in any letter case, named directly or through a link. An `.env.example` template stays allowed.
- A path or shell command that reaches into a `secrets` or `credentials` folder.
- Every call that cannot be judged: a missing or failing endpoint or judgement refuses.
- A built-in tool call that carries an argument the tool does not declare, so the policy judges the call Pi runs.
- A `grep` with an including glob. `grep` runs only without one: no glob, an empty one, or one that starts with `!`.

Before asking, the extension rewrites a path as Pi's tools do before they open it, such as a leading `@`, `~`, or a
file URL, and adds the path a link resolves to. For a file tool it sends the path only, never the content or the search
pattern. It reads the words of a shell command and is not a sandbox. The Muse hook's judgement is unchanged: it covers
`.env` names only.

## Precondition: Git Ignores Every Protected Path

The extension judges what a call names, not what a search returns, so `.gitignore` ignores every protected path in
every letter case. No nested ignore file may re-include one. Protection by ignore rules applies only inside a Git
checkout.

## What Pi Does Not Do

- It loads project extensions only from `.pi/extensions/` under the directory it was started in, and only in a project
  you trust. A session started in a subdirectory, or without trust, has no guard.
- It has no built-in subagents. An extension you install reads `.pi/agents/`, so a generated adapter proves nothing
  about discovery.
- It has no built-in web tool, so its profile declares the network grant unsupported.

## Enforcement

Unit tests hold the judgement to the coverage floor, and the `harness-tests` gate loads the extension against a
disposable checkout holding the repository's own endpoint and ignore file. That a given Pi session loaded it is unenforced by decision, because only a live session shows it.
