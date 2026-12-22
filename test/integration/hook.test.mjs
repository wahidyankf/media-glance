import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import nodePath from "node:path";
import test from "node:test";

/**
 * @param {string} name - Command name.
 * @param {readonly string[]} args - Command arguments.
 * @param {string} cwd - Fixture directory.
 * @returns {string} Redacted output.
 */
function command(name, args, cwd) {
  const result = spawnSync(name, args, { cwd, encoding: "utf8" });
  assert.equal(result.status, 0, redact(result.stderr));
  return redact(result.stdout).trim();
}

// A token-shaped marker assembled at run time from the six fragments of the
// catalog's public inert canary: the credential that write_inert_credential in
// ose-rules' scripts/public-safety/tests/run.sh writes. The fragments are public
// and inert, and the marker has the public-safety scanner's canary shape.
// The helper below keeps the marker out of any message a failing assertion prints.
const marker = ["ghp", "_", "8nW3cP6aB", "4yL9dU2xD", "7eS0qJ5rG", "1tM8vK3fZ"].join("");

/**
 * @param {string} text - Fixture output.
 * @returns {string} Redacted output.
 */
function redact(text) {
  return text.split(marker).join("<canary>");
}

/**
 * @param {string} text - Command fragment.
 * @returns {(command: string) => boolean} Command matcher.
 */
const includes = (text) => (command) => command.includes(text);

test("installed pre-push hook refuses a pushed leak and accepts a clean follow-up", () => {
  const root = mkdtempSync(nodePath.join(tmpdir(), "media-glance-git path-"));
  const repo = nodePath.join(root, "repo");
  const remote = nodePath.join(root, "remote.git");
  mkdirSync(repo);
  try {
    command("git", ["init", "--initial-branch=main"], repo);
    command("git", ["config", "user.name", "Synthetic fixture"], repo);
    command("git", ["config", "user.email", "fixture@example.invalid"], repo);
    cpSync(nodePath.resolve("scripts"), nodePath.join(repo, "scripts"), { recursive: true });
    mkdirSync(nodePath.join(repo, ".husky"));
    cpSync(nodePath.resolve(".husky/pre-push"), nodePath.join(repo, ".husky/pre-push"));
    writeFileSync(nodePath.join(repo, "README.md"), "Synthetic hook fixture.\n");
    command("git", ["add", "."], repo);
    command("git", ["commit", "-m", "chore: synthetic fixture"], repo);
    command("git", ["clone", "--bare", repo, remote], root);
    command("git", ["remote", "add", "origin", remote], repo);
    const initial = command("git", ["rev-parse", "HEAD"], repo);
    command(process.execPath, ["scripts/cli.mjs", "setup"], repo);
    assert.equal(command("git", ["config", "core.hooksPath"], repo), ".husky");

    writeFileSync(nodePath.join(repo, "notes.txt"), `leaked ${marker}\n`);
    command("git", ["add", "notes.txt"], repo);
    command("git", ["commit", "-m", "docs: add notes"], repo);
    const leaked = spawnSync("git", ["push", "origin", "main"], {
      cwd: repo,
      encoding: "utf8",
    });
    const rawOutput = leaked.stdout + leaked.stderr;
    const output = redact(rawOutput);
    assert.notEqual(leaked.status, 0, output);
    assert.match(output, /\[public-safety\] finding/u);
    assert.doesNotMatch(rawOutput, new RegExp(marker.slice(4, 13), "u"), "the scanner must not print the value");
    assert.match(command("git", ["ls-remote", "origin", "refs/heads/main"], repo), new RegExp(`^${initial}\\s`, "u"));

    command("git", ["reset", "--hard", initial], repo);
    writeFileSync(nodePath.join(repo, "notes.txt"), "Clean notes.\n");
    command("git", ["add", "notes.txt"], repo);
    command("git", ["commit", "-m", "docs: add clean notes"], repo);
    command("git", ["push", "origin", "main"], repo);
    const head = command("git", ["rev-parse", "HEAD"], repo);
    assert.match(command("git", ["ls-remote", "origin", "refs/heads/main"], repo), new RegExp(`^${head}\\s`, "u"));
    assert.match(readFileSync(nodePath.join(repo, ".husky/pre-push"), "utf8"), /set -euo pipefail/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// Runs one hook with fixture git and node commands on PATH. The fixture node
// logs the arguments and any standard input it receives, then exits with the
// status the case names, so the hook's dispatch and its failure are observable.
/**
 * @param {string} hookName - Hook to run.
 * @param {{args?: string[], stdin?: string, exit?: number}} options - Fixture options.
 * @returns {{status: number | null, dispatched: string}} Result and dispatch.
 */
function runHook(hookName, { args = [], stdin = "", exit = 0 }) {
  const root = mkdtempSync(nodePath.join(tmpdir(), "media-glance-hook-"));
  const bin = nodePath.join(root, "bin");
  mkdirSync(bin);
  writeFileSync(
    nodePath.join(bin, "git"),
    '#!/usr/bin/env bash\nif [[ "$1" == rev-parse ]]; then printf "%s\\n" "$FIXTURE_ROOT"; else exit 2; fi\n',
    { mode: 0o700 }
  );
  writeFileSync(
    nodePath.join(bin, "node"),
    '#!/usr/bin/env bash\nprintf "%s\\n" "$*" >> "$FIXTURE_LOG"\ncat >> "$FIXTURE_LOG"\nexit "$FIXTURE_EXIT"\n',
    { mode: 0o700 }
  );
  const log = nodePath.join(root, "log");
  writeFileSync(log, "");
  try {
    const result = spawnSync("bash", [nodePath.resolve(".husky", hookName), ...args], {
      encoding: "utf8",
      input: stdin,
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        FIXTURE_ROOT: root,
        FIXTURE_LOG: log,
        FIXTURE_EXIT: String(exit),
      },
    });
    return { status: result.status, dispatched: readFileSync(log, "utf8") };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("every hook is a one-line caller of the gate runner", () => {
  for (const hook of ["pre-commit", "commit-msg", "pre-push"]) {
    const text = readFileSync(nodePath.resolve(".husky", hook), "utf8");
    const calls = text.split("\n").filter((line) => line.includes("cli.mjs"));
    assert.equal(calls.length, 1, hook);
    assert.ok(calls[0]);
    assert.match(calls[0], new RegExp(`^node scripts/cli.mjs gate ${hook}`, "u"), hook);
    assert.ok(!text.includes("npm run"), `${hook} must not run a script directly`);
  }
});

test("pre-push hands the pushed range on standard input to the gate runner", () => {
  const stdin = "refs/heads/main aaaa refs/heads/main bbbb\n";
  const ok = runHook("pre-push", { stdin });
  assert.equal(ok.status, 0);
  assert.equal(ok.dispatched, `scripts/cli.mjs gate pre-push --push-updates-stdin\n${stdin}`);
  assert.equal(runHook("pre-push", { stdin, exit: 4 }).status, 4);
});

test("pre-commit dispatches the staged-file gate and propagates its failure", () => {
  const ok = runHook("pre-commit", {});
  assert.equal(ok.status, 0);
  assert.equal(ok.dispatched, "scripts/cli.mjs gate pre-commit\n");
  assert.equal(runHook("pre-commit", { exit: 3 }).status, 3);
});

test("commit-msg dispatches the message file to the gate runner and refuses failures", () => {
  const message = "/repo/.git/COMMIT_EDITMSG";
  const ok = runHook("commit-msg", { args: [message] });
  assert.equal(ok.status, 0);
  assert.equal(ok.dispatched, `scripts/cli.mjs gate commit-msg --message-file ${message}\n`);
  assert.equal(runHook("commit-msg", { args: [message], exit: 3 }).status, 3);
});

test("toolchain pins pnpm and the Oxc tools", () => {
  const pkg = JSON.parse(readFileSync(nodePath.resolve("package.json"), "utf8"));
  assert.equal(pkg.packageManager, "pnpm@12.29.0");
  assert.equal(pkg.engines.node, "24.24.0");
  assert.equal(pkg.devDependencies.oxlint, "1.97.0");
  assert.equal(pkg.devDependencies["oxlint-tsgolint"], "7.0.2009");
  assert.equal(pkg.devDependencies.oxfmt, "0.82.0");
  assert.equal(pkg.devDependencies.typescript, "7.0.2");
});

test("workflows install pinned tools and use frozen pnpm dependencies", () => {
  for (const workflow of [".github/workflows/pr-quality-gate.yml", ".github/workflows/e2e.yml"]) {
    const text = readFileSync(nodePath.resolve(workflow), "utf8");
    assert.match(text, /jdx\/mise-action@138657d3802327733c2c415677eb495ff96a46ca/u);
    assert.match(text, /version: 2026\.12\.6/u);
    assert.match(text, /pnpm install --frozen-lockfile/u);
    assert.doesNotMatch(text, /\bnpm (?:ci|install|run)\b/u);
    assert.doesNotMatch(text, /actions\/setup-node@/u);
  }
});

test("lint-staged pins Oxc tooling and formats staged sources and documents", () => {
  const pkg = JSON.parse(readFileSync(nodePath.resolve("package.json"), "utf8"));
  for (const name of ["husky", "lint-staged", "oxfmt", "oxlint"]) {
    assert.ok(pkg.devDependencies[name], `${name} must be a pinned devDependency`);
  }
  for (const name of ["@biomejs/biome", "prettier", "eslint"]) {
    assert.equal(pkg.devDependencies[name], undefined);
  }
  const staged = pkg["lint-staged"];
  assert.ok(staged, "package.json must declare a lint-staged map");
  for (const pattern of ["*.{js,mjs,cjs,json,css,html}", "*.{md,yml,yaml}"]) {
    assert.ok(staged[pattern].some(includes("oxfmt")), `staged ${pattern} files must be formatted with oxfmt`);
  }
  assert.ok(staged["*.go"].some(includes("gofmt -w")), "staged go sources must be formatted with gofmt");
  assert.ok(staged["*.sh"].some(includes("shfmt -w")), "staged shell scripts must be formatted with shfmt");
  for (const hook of [".husky/pre-commit", ".husky/pre-push"]) {
    assert.ok(staged[hook].some(includes("shfmt -w")), `extensionless hook ${hook} must be formatted with shfmt`);
  }
  assert.ok(
    staged["go.mod"].some(includes("go mod edit -fmt")),
    "staged go module files must be formatted with go mod edit"
  );
  assert.ok(staged["*.lua"].some(includes("stylua")), "staged lua sources must be formatted with stylua");
});

test("commitlint pins conventional config for commit messages", () => {
  const pkg = JSON.parse(readFileSync(nodePath.resolve("package.json"), "utf8"));
  for (const name of ["@commitlint/cli", "@commitlint/config-conventional"]) {
    assert.ok(pkg.devDependencies[name], `${name} must be a pinned devDependency`);
  }
  assert.match(
    readFileSync(nodePath.resolve("commitlint.config.mjs"), "utf8"),
    /@commitlint\/config-conventional/u,
    "commitlint must extend the conventional config"
  );
});
