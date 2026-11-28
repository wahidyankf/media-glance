import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

function command(name, args, cwd) {
  const result = spawnSync(name, args, { cwd, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

// A token-shaped marker assembled at run time, so this file never holds a whole
// token. It has the public-safety scanner's own canary shape.
const marker = [
  "ghp",
  "_",
  "7mQ2vN9rA",
  "5xK8bT3wC",
  "6dR1zH4pF",
  "0sJ7uL2eV",
].join("");

test("installed pre-push hook refuses a pushed leak and accepts a clean follow-up", () => {
  const root = mkdtempSync(join(tmpdir(), "media-glance-git path-"));
  const repo = join(root, "repo");
  const remote = join(root, "remote.git");
  mkdirSync(repo);
  try {
    command("git", ["init", "--bare", "--initial-branch=main", remote], root);
    command("git", ["init", "--initial-branch=main"], repo);
    command("git", ["config", "user.name", "Synthetic fixture"], repo);
    command("git", ["config", "user.email", "fixture@example.invalid"], repo);
    cpSync(resolve("scripts"), join(repo, "scripts"), { recursive: true });
    mkdirSync(join(repo, ".husky"));
    cpSync(resolve(".husky/pre-push"), join(repo, ".husky/pre-push"));
    writeFileSync(join(repo, "README.md"), "Synthetic hook fixture.\n");
    command("git", ["add", "."], repo);
    command("git", ["commit", "-m", "chore: synthetic fixture"], repo);
    command("git", ["remote", "add", "origin", remote], repo);
    command("git", ["push", "--no-verify", "origin", "main"], repo);
    const initial = command("git", ["rev-parse", "HEAD"], repo);
    command(process.execPath, ["scripts/cli.mjs", "setup"], repo);
    assert.equal(command("git", ["config", "core.hooksPath"], repo), ".husky");

    writeFileSync(join(repo, "notes.txt"), `leaked ${marker}\n`);
    command("git", ["add", "notes.txt"], repo);
    command("git", ["commit", "-m", "docs: add notes"], repo);
    const leaked = spawnSync("git", ["push", "origin", "main"], {
      cwd: repo,
      encoding: "utf8",
    });
    const output = leaked.stdout + leaked.stderr;
    assert.notEqual(leaked.status, 0, output);
    assert.match(output, /\[public-safety\] finding/);
    assert.doesNotMatch(
      output,
      new RegExp(marker.slice(4, 13)),
      "the scanner must not print the value",
    );
    assert.match(
      command("git", ["ls-remote", "origin", "refs/heads/main"], repo),
      new RegExp(`^${initial}\\s`),
    );

    command("git", ["reset", "--hard", initial], repo);
    writeFileSync(join(repo, "notes.txt"), "Clean notes.\n");
    command("git", ["add", "notes.txt"], repo);
    command("git", ["commit", "-m", "docs: add clean notes"], repo);
    command("git", ["push", "origin", "main"], repo);
    const head = command("git", ["rev-parse", "HEAD"], repo);
    assert.match(
      command("git", ["ls-remote", "origin", "refs/heads/main"], repo),
      new RegExp(`^${head}\\s`),
    );
    assert.match(
      readFileSync(join(repo, ".husky/pre-push"), "utf8"),
      /set -euo pipefail/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
