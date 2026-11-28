import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

// Runs one hook with fixture git and node commands on PATH. The fixture node
// logs the arguments and any standard input it receives, then exits with the
// status the case names, so the hook's dispatch and its failure are observable.
function runHook(hookName, { args = [], stdin = "", exit = 0 }) {
  const root = mkdtempSync(join(tmpdir(), "media-glance-hook-"));
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(
    join(bin, "git"),
    '#!/usr/bin/env bash\nif [[ "$1" == rev-parse ]]; then printf "%s\\n" "$FIXTURE_ROOT"; else exit 2; fi\n',
    { mode: 0o700 },
  );
  writeFileSync(
    join(bin, "node"),
    '#!/usr/bin/env bash\nprintf "%s\\n" "$*" >> "$FIXTURE_LOG"\ncat >> "$FIXTURE_LOG"\nexit "$FIXTURE_EXIT"\n',
    { mode: 0o700 },
  );
  const log = join(root, "log");
  writeFileSync(log, "");
  try {
    const result = spawnSync("bash", [resolve(".husky", hookName), ...args], {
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
    const text = readFileSync(resolve(".husky", hook), "utf8");
    const calls = text.split("\n").filter((line) => line.includes("cli.mjs"));
    assert.equal(calls.length, 1, hook);
    assert.match(
      calls[0],
      new RegExp(`^node scripts/cli.mjs gate ${hook}`),
      hook,
    );
    assert.ok(
      !text.includes("npm run"),
      `${hook} must not run a script directly`,
    );
  }
});

test("pre-push hands the pushed range on standard input to the gate runner", () => {
  const stdin = "refs/heads/main aaaa refs/heads/main bbbb\n";
  const ok = runHook("pre-push", { stdin });
  assert.equal(ok.status, 0);
  assert.equal(
    ok.dispatched,
    `scripts/cli.mjs gate pre-push --push-updates-stdin\n${stdin}`,
  );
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
  assert.equal(
    ok.dispatched,
    `scripts/cli.mjs gate commit-msg --message-file ${message}\n`,
  );
  assert.equal(runHook("commit-msg", { args: [message], exit: 3 }).status, 3);
});

test("lint-staged pins husky tooling and checks staged sources with biome", () => {
  const pkg = JSON.parse(readFileSync(resolve("package.json"), "utf8"));
  for (const name of ["husky", "lint-staged", "@biomejs/biome"])
    assert.ok(
      pkg.devDependencies[name],
      `${name} must be a pinned devDependency`,
    );
  assert.ok(!pkg.devDependencies.eslint, "eslint must be replaced by biome");
  assert.ok(
    pkg.devDependencies.prettier,
    "prettier must stay pinned for documents biome cannot format",
  );
  const staged = pkg["lint-staged"];
  assert.ok(staged, "package.json must declare a lint-staged map");
  assert.ok(
    staged["*.{js,mjs,cjs,json,css,html}"].some((command) =>
      command.includes("biome format --write"),
    ),
    "staged sources must be formatted with biome",
  );
  assert.ok(
    staged["*.{md,yml,yaml}"].some((command) =>
      command.includes("prettier --write"),
    ),
    "staged documents must be formatted with prettier",
  );
  for (const [pattern, commands] of Object.entries(staged)) {
    if (pattern.includes("md") || pattern.includes("yaml")) continue;
    assert.ok(
      commands.every((command) => !command.includes("prettier")),
      `prettier must only own documents: ${pattern}`,
    );
  }
  assert.ok(
    staged["*.go"].some((command) => command.includes("gofmt -w")),
    "staged go sources must be formatted with gofmt",
  );
  assert.ok(
    staged["*.sh"].some((command) => command.includes("shfmt -w")),
    "staged shell scripts must be formatted with shfmt",
  );
  for (const hook of [".husky/pre-commit", ".husky/pre-push"])
    assert.ok(
      staged[hook].some((command) => command.includes("shfmt -w")),
      `extensionless hook ${hook} must be formatted with shfmt`,
    );
  assert.ok(
    staged["go.mod"].some((command) => command.includes("go mod edit -fmt")),
    "staged go module files must be formatted with go mod edit",
  );
  assert.ok(
    staged["*.lua"].some((command) => command.includes("stylua")),
    "staged lua sources must be formatted with stylua",
  );
});

test("commitlint pins conventional config for commit messages", () => {
  const pkg = JSON.parse(readFileSync(resolve("package.json"), "utf8"));
  for (const name of ["@commitlint/cli", "@commitlint/config-conventional"])
    assert.ok(
      pkg.devDependencies[name],
      `${name} must be a pinned devDependency`,
    );
  assert.match(
    readFileSync(resolve("commitlint.config.mjs"), "utf8"),
    /@commitlint\/config-conventional/,
    "commitlint must extend the conventional config",
  );
});
