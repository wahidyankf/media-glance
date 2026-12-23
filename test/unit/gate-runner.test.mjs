import assert from "node:assert/strict";
import test from "node:test";
import { parseGateArgs, pushRanges, runSurface, runTarget } from "#scripts/gate-runner.mjs";
import { registry } from "#scripts/gates.mjs";

const COMMIT_RANGE_ARGUMENT_COUNT = 4;
const COMMIT_SHA_LENGTH = 40;
const EXPECTED_PUSHED_RANGES = 2;

const ZERO = "0".repeat(COMMIT_SHA_LENGTH);
const SHA_A = "a".repeat(COMMIT_SHA_LENGTH);
const SHA_B = "b".repeat(COMMIT_SHA_LENGTH);
const SHA_C = "c".repeat(COMMIT_SHA_LENGTH);
const scanner = "scripts/public-safety/check.sh";

// A dependency set that records every process, directory change, and git read.
/**
 * @typedef {{command: string, args: string[], options: import("node:child_process").SpawnSyncOptions}} CommandCall
 * @typedef {{command?: string, args?: string[], options?: import("node:child_process").SpawnSyncOptions,
 *   mkdir?: string, remove?: string, git?: string[]}} RecordedCall
 * @param {Partial<import("#scripts/gate-runner.mjs").GateDeps>} [overrides]
 * @returns {import("#scripts/gate-runner.mjs").GateDeps & {calls: RecordedCall[]}} Fixture dependencies.
 */
function fakeDeps(overrides = {}) {
  /** @type {RecordedCall[]} */
  const calls = [];
  /** @type {import("#scripts/gate-runner.mjs").GateDeps & {calls: RecordedCall[]}} */
  const deps = {
    calls,
    env: {},
    execPath: "/node",
    git: (argv) => {
      calls.push({ git: argv });
      return SHA_C;
    },
    inventory: () => ["web/app.js"],
    io: {
      mkdirSync: (path) => calls.push({ mkdir: path }),
      readFileSync: () => "",
      readdirSync: () => [],
      rmSync: (path) => calls.push({ remove: path }),
      statSync: () => ({ mtimeMs: 0 }),
    },
    now: () => 1,
    readStdin: () => "",
    root: "/repo",
    run: (command, args, options) => {
      calls.push({ args, command, options });
      return { status: 0, stdout: "" };
    },
    ...overrides,
  };
  return deps;
}
/**
 * @param {RecordedCall} call
 * @returns {call is RecordedCall & CommandCall} Whether this record is a process call.
 */
function isCommand(call) {
  if (call.command === undefined) {
    return false;
  }
  assert.ok(call.args !== undefined && call.options !== undefined, "Expected command arguments and options");
  return true;
}
/**
 * @param {ReturnType<typeof fakeDeps>} deps
 * @returns {CommandCall[]} The recorded process calls.
 */
const commandsOf = (deps) => deps.calls.filter(isCommand);

await test("command records must include their arguments and options", () => {
  const deps = fakeDeps();
  deps.calls.push({ command: "pnpm" });
  assert.throws(() => commandsOf(deps), /Expected command arguments and options/u);
});

void test("parseGateArgs reads the surface and each selector flag", () => {
  assert.deepEqual(parseGateArgs(["pull-request", "--entry", "lint-format", "--base", SHA_A, "--head", SHA_B]), {
    base: SHA_A,
    entry: "lint-format",
    head: SHA_B,
    surface: "pull-request",
  });
  assert.deepEqual(parseGateArgs(["commit-msg", "--message-file", "/tmp/m", "--push-updates-stdin"]), {
    messageFile: "/tmp/m",
    pushUpdatesStdin: true,
    surface: "commit-msg",
  });
});

void test("parseGateArgs refuses an unknown option and a flag without a value", () => {
  assert.throws(() => parseGateArgs(["pre-push", "--nope"]), /Unknown gate option: --nope/u);
  assert.throws(() => parseGateArgs(["pre-push", "--entry"]), /--entry needs a value/u);
  assert.throws(() => parseGateArgs(["pre-push", "--entry", "--base", SHA_A]), /--entry needs a value/u);
});

void test("pushRanges scans an update from its remote commit to its local commit", () => {
  /** @type {Array<[string, string]>} */
  const seen = [];
  const ranges = pushRanges(`refs/heads/main ${SHA_A} refs/heads/main ${SHA_B}\n`, (head, ref) => {
    seen.push([head, ref]);
    return SHA_C;
  });
  assert.deepEqual(ranges, [{ base: SHA_B, head: SHA_A }]);
  assert.deepEqual(seen, []);
});

void test("pushRanges starts a new branch at its merge base with origin/main", () => {
  /** @type {Array<[string, string]>} */
  const seen = [];
  const ranges = pushRanges(`refs/heads/new ${SHA_A} refs/heads/new ${ZERO}`, (head, ref) => {
    seen.push([head, ref]);
    return SHA_C;
  });
  assert.deepEqual(ranges, [{ base: SHA_C, head: SHA_A }]);
  assert.deepEqual(seen, [[SHA_A, "origin/main"]]);
});

// A merge base lookup that the case must never reach.
const noMergeBase = () => assert.fail("no merge base is needed");

void test("pushRanges adds no range for a deleted ref and refuses an empty or malformed input", () => {
  assert.deepEqual(pushRanges(`refs/heads/gone ${ZERO} refs/heads/gone ${SHA_B}`, noMergeBase), []);
  assert.deepEqual(
    pushRanges(`refs/heads/a ${SHA_A} refs/heads/a ${SHA_B}\nrefs/heads/b ${SHA_B} refs/heads/b ${SHA_C}`, noMergeBase)
      .length,
    EXPECTED_PUSHED_RANGES
  );
  assert.throws(() => pushRanges(" \n ", noMergeBase), /no pushed range/u);
  assert.throws(() => pushRanges("only two", noMergeBase), /malformed update line/u);
});

void test("a hook surface runs its one entry and names the command it runs", () => {
  const deps = fakeDeps();
  runSurface({ surface: "pre-commit" }, deps);
  const [call] = commandsOf(deps);
  assert.ok(call);
  assert.equal(call.command, "pnpm");
  assert.deepEqual(call.args, ["exec", "lint-staged"]);
  assert.equal(call.options.cwd, "/repo");
});

void test("commit-msg needs the message file and lints exactly that file", () => {
  assert.throws(
    () => runSurface({ surface: "commit-msg" }, fakeDeps()),
    /gate commit-msg: entry commit-message failed: --message-file is required/u
  );
  const deps = fakeDeps();
  runSurface({ messageFile: "/repo/.git/MSG", surface: "commit-msg" }, deps);
  const [call] = commandsOf(deps);
  assert.ok(call);
  assert.deepEqual(call.args, ["exec", "commitlint", "--edit", "/repo/.git/MSG"]);
});

void test("pre-push scans each pushed range with the public-safety scanner", () => {
  assert.throws(() => runSurface({ surface: "pre-push" }, fakeDeps()), /pre-push needs --push-updates-stdin/u);
  const deps = fakeDeps({
    readStdin: () => `refs/heads/x ${SHA_A} refs/heads/x ${SHA_B}\n`,
  });
  runSurface({ pushUpdatesStdin: true, surface: "pre-push" }, deps);
  const [scan] = commandsOf(deps);
  assert.ok(scan?.options.env);
  assert.equal(scan.args.length, 0);
  assert.equal(scan.command, scanner);
  assert.equal(scan.options.env.RHINO_GATE_SURFACE, "pre-push");
  assert.equal(scan.options.env.PUBLIC_SAFETY_BASE, SHA_B);
  assert.equal(scan.options.env.PUBLIC_SAFETY_HEAD, SHA_A);
  assert.equal(scan.options.env.PUBLIC_SAFETY_MESSAGE, undefined);
});

void test("pre-push with a new branch scans from the merge base the git reader returns", () => {
  const deps = fakeDeps({
    readStdin: () => `refs/heads/new ${SHA_A} refs/heads/new ${ZERO}`,
  });
  runSurface({ pushUpdatesStdin: true, surface: "pre-push" }, deps);
  const git = deps.calls.find((call) => call.git);
  assert.ok(git);
  assert.deepEqual(git.git, ["merge-base", SHA_A, "origin/main"]);
  const [scan] = commandsOf(deps);
  assert.ok(scan?.options.env);
  assert.equal(scan.options.env.PUBLIC_SAFETY_BASE, SHA_C);
});

void test("an unknown surface or entry is refused by name", () => {
  assert.throws(() => runSurface({ surface: "nightly" }, fakeDeps()), /Unknown gate surface: nightly/u);
  assert.throws(
    () => runSurface({ entry: "ghost", surface: "pull-request" }, fakeDeps()),
    /pull-request has no entry ghost/u
  );
});

void test("a surface stops at its first failing entry and names it", () => {
  const deps = fakeDeps({
    run: (command, args, options) => {
      deps.calls.push({ args, command, options });
      return { status: 1, stdout: "" };
    },
  });
  assert.throws(
    () => runSurface({ surface: "pull-request" }, deps),
    /gate pull-request: entry lint-format failed: \/node exited 1/u
  );
  assert.equal(commandsOf(deps).length, 1);
});

void test("lint-format hands the captured Neovim runtime to the Lua language server", () => {
  const deps = fakeDeps({
    run: (command, args, options) => {
      deps.calls.push({ args, command, options });
      return { status: 0, stdout: command === "nvim" ? "/rt\n" : "" };
    },
  });
  runSurface({ entry: "lint-format", surface: "pull-request" }, deps);
  const server = commandsOf(deps).find((call) => call.command.endsWith("lua-language-server"));
  assert.ok(server?.options.env);
  assert.equal(server.options.env.VIMRUNTIME, "/rt");
  assert.ok(deps.calls.some((call) => call.mkdir === "/repo/.coverage"));
});

void test("lint-format refuses formatter output on a tree that should be clean", () => {
  const deps = fakeDeps({
    run: (command, args, options) => {
      deps.calls.push({ args, command, options });
      return { status: 0, stdout: command === "gofmt" ? "main.go" : "" };
    },
  });
  assert.throws(
    () => runSurface({ entry: "lint-format", surface: "pull-request" }, deps),
    /printed output on a clean tree: main.go/u
  );
});

void test("lint-format refuses a Neovim runtime that prints nothing", () => {
  assert.throws(
    () =>
      runSurface(
        { entry: "lint-format", surface: "pull-request" },
        fakeDeps({
          run: () => ({ status: 0, stdout: "" }),
        })
      ),
    /nvim printed no VIMRUNTIME/u
  );
});

void test("a coverage entry clears its own report, then checks it", () => {
  const deps = fakeDeps();
  assert.throws(
    () => runSurface({ entry: "unit-go", surface: "pull-request" }, deps),
    /gate pull-request: entry unit-go failed/u
  );
  assert.ok(deps.calls.some((call) => call.mkdir === "/repo/.coverage"));
  assert.ok(deps.calls.some((call) => call.remove === "/repo/.coverage/go.out"));
});

void test("commit-messages and leak-scan-range need the declared base and head", () => {
  assert.throws(
    () => runSurface({ entry: "commit-messages", surface: "pull-request" }, fakeDeps()),
    /--base is required/u
  );
  assert.throws(
    () => runSurface({ base: SHA_A, entry: "leak-scan-range", surface: "pull-request" }, fakeDeps()),
    /--head is required/u
  );
});

void test("leak-scan-range screens the tree, then the declared range", () => {
  const deps = fakeDeps();
  runSurface(
    {
      base: SHA_A,
      entry: "leak-scan-range",
      head: SHA_B,
      surface: "pull-request",
    },
    deps
  );
  const [tree, range] = commandsOf(deps);
  assert.ok(tree?.options.env);
  assert.ok(range?.options.env);
  assert.equal(tree.options.env.RHINO_GATE_SURFACE, "pull-request");
  assert.equal(tree.options.env.PUBLIC_SAFETY_BASE, undefined);
  assert.equal(range.options.env.PUBLIC_SAFETY_BASE, SHA_A);
  assert.equal(range.options.env.PUBLIC_SAFETY_HEAD, SHA_B);
});

void test("commit-messages lints the declared range and wiring runs the runner check", () => {
  const deps = fakeDeps();
  runSurface(
    {
      base: SHA_A,
      entry: "commit-messages",
      head: SHA_B,
      surface: "pull-request",
    },
    deps
  );
  const [message] = commandsOf(deps);
  assert.ok(message);
  assert.deepEqual(message.args.slice(-COMMIT_RANGE_ARGUMENT_COUNT), ["--from", SHA_A, "--to", SHA_B]);
  const wiring = fakeDeps();
  runSurface({ entry: "wiring", surface: "pull-request" }, wiring);
  const [call] = commandsOf(wiring);
  assert.ok(call);
  assert.deepEqual(call.args, ["scripts/cli.mjs", "wiring"]);
});

void test("the scheduled surface runs the real installer test under nvim", () => {
  const deps = fakeDeps();
  runSurface({ surface: "scheduled" }, deps);
  const [call] = commandsOf(deps);
  assert.ok(call);
  assert.equal(call.command, "nvim");
  assert.deepEqual(call.args, ["--headless", "-u", "NONE", "-l", "test/lua/e2e.lua"]);
});

void test("a test target runs its entries in the order it lists them", () => {
  const deps = fakeDeps();
  runTarget("test-behaviour-coverage", deps);
  assert.deepEqual(
    commandsOf(deps).map((call) => call.command),
    ["./rhino"]
  );
});

await test("a command requiring captured text fails closed when no text is returned", () => {
  const deps = fakeDeps({ run: () => ({ status: 0 }) });
  assert.throws(() => runSurface({ entry: "lint-format", surface: "pull-request" }, deps), /returned no text output/u);
});

await test("a registry command without an executable is refused", () => {
  const entry = registry.find((item) => item.id === "commit-message");
  assert.ok(entry);
  const original = entry.run.argv;
  try {
    entry.run.argv = () => [{ argv: [] }];
    assert.throws(() => runSurface({ surface: "commit-msg" }, fakeDeps()), /Gate command is empty/u);
  } finally {
    entry.run.argv = original;
  }
});

await test("a target refuses a missing registry entry", () => {
  const index = registry.findIndex((item) => item.id === "behaviour-coverage");
  assert.notEqual(index, -1);
  const [entry] = registry.splice(index, 1);
  assert.ok(entry);
  try {
    assert.throws(() => runTarget("test-behaviour-coverage", fakeDeps()), /Unknown gate entry: behaviour-coverage/u);
  } finally {
    registry.splice(index, 0, entry);
  }
});
