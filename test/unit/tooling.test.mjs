import assert from "node:assert/strict";
import nodePath from "node:path";
import { stdout as standardOutput } from "node:process";
import test, { afterEach, mock } from "node:test";
import { build, checkCoverage, checked, dispatch, inventory, main, release, vendor } from "#scripts/tooling.mjs";
import { memoryFs } from "./memory-fs.mjs";

afterEach(() => {
  mock.reset();
});

const EXPECTED_JS_LINE_COUNT = 200;
const EXPECTED_LUA_COVERAGE_PERCENT = 99;
const EXPECTED_RELEASE_ARCHIVES = 4;
const STALE_REPORT_START_TIME = 1000;

// The host every dispatch test runs on, given in full so no test reads the process.
/** @type {{platform: NodeJS.Platform, arch: string, env: NodeJS.ProcessEnv, execPath: string}} */
const host = { arch: "x64", env: {}, execPath: "/node", platform: "linux" };
const ok = () => ({ status: 0, stdout: "" });
const clock = () => 0;
const noSubprocess = () => assert.fail("this command runs no subprocess");
const SHA_LENGTH = 40;
/**
 * @template {object} T - Extra fixture overrides.
 * @param {ReturnType<typeof memoryFs>} fs
 * @param {T} extra
 * @returns {Omit<ReturnType<typeof memoryFs> & {host: typeof host}, keyof T> & T} The fixture IO and host.
 */
const dispatchIo = (fs, extra) => ({ ...fs, host, ...extra });
/**
 * @param {NonNullable<Parameters<typeof checked>[3]>} run
 * @param {ReturnType<typeof memoryFs>} fs
 * @param {object} [extra]
 * @returns {NonNullable<Parameters<typeof main>[2]>} The command options.
 */
const options = (run, fs, extra = {}) => ({
  io: dispatchIo(fs, {}),
  now: clock,
  run,
  ...extra,
});

// A fresh in-memory tree rooted at /repo for one case.
/**
 * @template T - Return type of the fixture callback.
 * @param {(root: string, fs: ReturnType<typeof memoryFs>) => T} fn
 * @returns {T} The fixture callback result.
 */
function scratch(fn) {
  const fs = memoryFs();
  fs.mkdirSync("/repo", { recursive: true });
  return fn("/repo", fs);
}
/**
 * @param {ReturnType<typeof memoryFs>} fs
 * @param {string} root
 */
function source(fs, root) {
  for (const dir of [
    "scripts",
    "web",
    "lua",
    "internal",
    "node_modules",
    "test/lua",
    ".pi/extensions",
    ".opencode/plugins",
  ]) {
    fs.mkdirSync(nodePath.join(root, dir), { recursive: true });
  }
  fs.writeFileSync(nodePath.join(root, "web/app.js"), "");
  fs.writeFileSync(nodePath.join(root, "scripts/tool.mjs"), "");
  fs.writeFileSync(nodePath.join(root, ".pi/extensions/guard.js"), "");
  fs.writeFileSync(nodePath.join(root, ".opencode/plugins/session.ts"), "");
  fs.writeFileSync(nodePath.join(root, "lua/init.lua"), "");
  fs.writeFileSync(nodePath.join(root, "main.go"), "");
  fs.writeFileSync(nodePath.join(root, "main_test.go"), "");
}
/**
 * @param {ReturnType<typeof memoryFs>} fs
 * @param {string} root
 * @param {{go?: string, lua?: unknown, js?: unknown}} [alter]
 */
function reports(fs, root, alter = {}) {
  fs.mkdirSync(nodePath.join(root, ".coverage/js"), { recursive: true });
  fs.writeFileSync(
    nodePath.join(root, ".coverage/go.out"),
    alter.go ?? "mode: set\ngithub.com/wahidyankf/media-glance/main.go:1.1,1.2 100 1\n"
  );
  fs.writeFileSync(
    nodePath.join(root, ".coverage/lua.json"),
    JSON.stringify(alter.lua ?? { files: { "lua/init.lua": { covered: 99, total: 100 } } })
  );
  fs.writeFileSync(
    nodePath.join(root, ".coverage/js/coverage-summary.json"),
    JSON.stringify(
      alter.js ?? {
        total: {},
        [nodePath.join(root, "web/app.js")]: { lines: { covered: 99, total: 100 } },
        [nodePath.join(root, "scripts/tool.mjs")]: {
          lines: { covered: 100, total: 100 },
        },
        // Present with no lines, so the totals each case asserts stay its own.
        [nodePath.join(root, ".pi/extensions/guard.js")]: {
          lines: { covered: 0, total: 0 },
        },
        [nodePath.join(root, ".opencode/plugins/session.ts")]: {
          lines: { covered: 0, total: 0 },
        },
      }
    )
  );
}
/**
 * @param {ReturnType<typeof memoryFs>} fs
 * @param {string} root
 */
function vendorFixture(fs, root) {
  source(fs, root);
  fs.writeFileSync(
    nodePath.join(root, "package.json"),
    JSON.stringify({
      devDependencies: { katex: "0.18.3", mermaid: "11.16.1" },
    })
  );
  for (const name of ["mermaid", "katex"]) {
    fs.mkdirSync(nodePath.join(root, "node_modules", name, "dist"), { recursive: true });
    fs.writeFileSync(
      nodePath.join(root, "node_modules", name, "package.json"),
      JSON.stringify({ version: name === "mermaid" ? "11.16.1" : "0.18.3" })
    );
  }
  fs.mkdirSync(nodePath.join(root, "node_modules/mermaid/dist/chunks/mermaid.esm.min"), {
    recursive: true,
  });
  fs.writeFileSync(nodePath.join(root, "node_modules/mermaid/dist/mermaid.esm.min.mjs"), "graph");
  fs.writeFileSync(nodePath.join(root, "node_modules/mermaid/dist/chunks/mermaid.esm.min/katex-C5OPUE3Q.mjs"), "old");
  fs.writeFileSync(
    nodePath.join(root, "node_modules/mermaid/dist/chunks/mermaid.esm.min/chunk-NLANEA3F.mjs"),
    "fixture row expression fill:at?o:f,stroke:i"
  );
  fs.writeFileSync(nodePath.join(root, "node_modules/katex/dist/katex.mjs"), 'var version = "0.18.3";');
}

void test("coverage uses raw independent metrics and rejects every language below threshold", () =>
  scratch((root, fs) => {
    source(fs, root);
    reports(fs, root);
    const result = checkCoverage(root, 0, fs);
    assert.ok(result.lua);
    assert.ok(result.js);
    assert.equal(result.lua.percent, EXPECTED_LUA_COVERAGE_PERCENT);
    assert.equal(result.js.total, EXPECTED_JS_LINE_COUNT);
    for (const lang of ["go", "lua", "js"]) {
      /** @type {Record<string, unknown>} */
      let bad;
      if (lang === "go") {
        bad = {
          go: "mode: set\ngithub.com/wahidyankf/media-glance/main.go:1.1,1.2 98 1\ngithub.com/wahidyankf/media-glance/main.go:2.1,2.2 2 0\n",
        };
      } else if (lang === "lua") {
        bad = { lua: { files: { "lua/init.lua": { covered: 98, total: 100 } } } };
      } else {
        bad = {
          js: {
            ".opencode/plugins/session.ts": {
              lines: { covered: 0, total: 0 },
            },
            ".pi/extensions/guard.js": {
              lines: { covered: 0, total: 0 },
            },
            "scripts/tool.mjs": { lines: { covered: 100, total: 100 } },
            "web/app.js": { lines: { covered: 97, total: 100 } },
          },
        };
      }
      reports(fs, root, bad);
      assert.throws(() => checkCoverage(root, 0, fs), new RegExp(`${lang} coverage below`, "u"));
    }
  }));
void test("harness bindings are part of the JavaScript coverage inventory", () =>
  scratch((root, fs) => {
    source(fs, root);
    for (const left of [".pi/extensions/guard.js", ".opencode/plugins/session.ts"]) {
      /** @type {Record<string, unknown>} */
      const entries = {
        ".opencode/plugins/session.ts": {
          lines: { covered: 100, total: 100 },
        },
        ".pi/extensions/guard.js": { lines: { covered: 100, total: 100 } },
        "scripts/tool.mjs": { lines: { covered: 100, total: 100 } },
        total: {},
        "web/app.js": { lines: { covered: 100, total: 100 } },
      };
      const remaining = Object.fromEntries(Object.entries(entries).filter(([key]) => key !== left));
      reports(fs, root, { js: remaining });
      assert.throws(() => checkCoverage(root, 0, fs, undefined, ["js"]), /inventory is incomplete/u, left);
    }
  }));

void test("coverage rejects stale, missing, malformed, zero and unloaded reports", () =>
  scratch((root, fs) => {
    source(fs, root);
    reports(fs, root);
    assert.throws(() => checkCoverage(root, STALE_REPORT_START_TIME, fs), /stale/u);
    reports(fs, root, { go: "mode: set\nmalformed" });
    assert.throws(() => checkCoverage(root, 0, fs), /Malformed/u);
    reports(fs, root, {
      go: "mode: set\ngithub.com/wahidyankf/media-glance/main.go:1.1,1.2 0 0\n",
    });
    assert.throws(() => checkCoverage(root, 0, fs), /below/u);
    reports(fs, root, { lua: { files: {} } });
    assert.throws(() => checkCoverage(root, 0, fs), /incomplete/u);
    reports(fs, root, {
      lua: { files: { "lua/init.lua": { covered: 101, total: 100 } } },
    });
    assert.throws(() => checkCoverage(root, 0, fs), /Invalid/u);
    reports(fs, root, {
      js: { "unknown.js": { lines: { covered: 1, total: 1 } } },
    });
    assert.throws(() => checkCoverage(root, 0, fs), /Unexpected/u);
    reports(fs, root);
    fs.writeFileSync(nodePath.join(root, "web/unloaded.js"), "");
    assert.throws(() => checkCoverage(root, 0, fs), /inventory/u);
    fs.rmSync(nodePath.join(root, ".coverage/go.out"));
    assert.throws(() => checkCoverage(root, 0, fs), /ENOENT/u);
  }));
void test("inventory is recursive and ignores generated vendor; subprocesses fail closed", () =>
  scratch((root, fs) => {
    source(fs, root);
    fs.mkdirSync(nodePath.join(root, "web/vendor"));
    fs.writeFileSync(nodePath.join(root, "web/vendor/upstream.js"), "");
    fs.mkdirSync(nodePath.join(root, "web/nested"));
    fs.writeFileSync(nodePath.join(root, "web/nested/other.js"), "");
    assert.deepEqual(inventory(root, "web", /\.js$/u, fs), ["web/app.js", "web/nested/other.js"]);
    assert.equal(checked("x", [], {}, ok).status, 0);
    assert.throws(() => checked("x", [], {}, () => ({ error: new Error("spawn") })), /spawn/u);
    assert.throws(() => checked("x", [], {}, () => ({ status: null })), /without a status/u);
  }));
void test("vendor command stages the pinned Mermaid declarations", () =>
  scratch((root, fs) => {
    vendorFixture(fs, root);
    dispatch("vendor", root, noSubprocess, dispatchIo(fs, {}), clock);
    assert.equal(
      fs.readFileSync(nodePath.join(root, "web/vendor/mermaid.esm.min.d.mts"), "utf8"),
      'export { default } from "mermaid";\n'
    );
  }));

void test("vendor stages only the selected Mermaid graph with patched exact KaTeX", () =>
  scratch(
    (
      /** @type {string} */
      root,
      /** @type {ReturnType<typeof memoryFs>} */
      fs
    ) => {
      vendorFixture(fs, root);
      fs.writeFileSync(
        nodePath.join(root, "node_modules/mermaid/dist/chunks/mermaid.esm.min/debug.mjs.map"),
        "large source map"
      );
      vendor(root, fs);
      assert.equal(
        fs.readFileSync(nodePath.join(root, "web/vendor/mermaid.esm.min.d.mts"), "utf8"),
        `export { default } from "mermaid";\n`
      );
      assert.throws(
        () => fs.readFileSync(nodePath.join(root, "web/vendor/chunks/mermaid.esm.min/debug.mjs.map")),
        /ENOENT/u
      );
      assert.equal(
        fs.readFileSync(nodePath.join(root, "web/vendor/chunks/mermaid.esm.min/katex-C5OPUE3Q.mjs"), "utf8"),
        'var version = "0.18.3";'
      );
      fs.writeFileSync(nodePath.join(root, "node_modules/katex/package.json"), '{"version":"0.0.0"}');
      assert.throws(() => vendor(root, fs), /exact pin/u);
      fs.writeFileSync(nodePath.join(root, "node_modules/katex/package.json"), '{"version":"0.18.3"}');
      fs.writeFileSync(nodePath.join(root, "node_modules/katex/dist/katex.mjs"), "wrong");
      assert.throws(() => vendor(root, fs), /marker/u);
      fs.writeFileSync(nodePath.join(root, "node_modules/katex/dist/katex.mjs"), 'var version = "0.18.3";');
      fs.rmSync(nodePath.join(root, "node_modules/mermaid/dist/chunks/mermaid.esm.min/katex-C5OPUE3Q.mjs"));
      assert.throws(() => vendor(root, fs), /chunk changed/u);
    }
  ));
await test("vendor rejects missing or non-string package versions", () =>
  scratch((root, fs) => {
    vendorFixture(fs, root);
    const manifest = nodePath.join(root, "package.json");
    for (const invalid of [null, {}, { devDependencies: null }, { devDependencies: {} }]) {
      fs.writeFileSync(manifest, JSON.stringify(invalid));
      assert.throws(() => vendor(root, fs), /invalid vendor dependency pins/iu);
    }
    fs.writeFileSync(manifest, JSON.stringify({ devDependencies: { katex: "0.18.3", mermaid: false } }));
    fs.writeFileSync(nodePath.join(root, "node_modules/mermaid/package.json"), JSON.stringify({ version: false }));
    assert.throws(() => vendor(root, fs), /invalid vendor dependency pins/iu);
    fs.writeFileSync(manifest, JSON.stringify({ devDependencies: { katex: "0.18.3", mermaid: "11.16.1" } }));
    for (const invalid of [null, {}, { version: false }, { version: "wrong" }]) {
      fs.writeFileSync(nodePath.join(root, "node_modules/mermaid/package.json"), JSON.stringify(invalid));
      assert.throws(() => vendor(root, fs), /exact pin/u);
    }
  }));
void test("ER compatibility staging preserves explicit fill and refuses missing or drifted renderer input", () =>
  scratch((root, fs) => {
    vendorFixture(fs, root);
    const chunkPath = nodePath.join(root, "node_modules/mermaid/dist/chunks/mermaid.esm.min/chunk-NLANEA3F.mjs");
    const output = nodePath.join(root, "web/vendor/chunks/mermaid.esm.min/chunk-NLANEA3F.mjs");
    vendor(root, fs);
    assert.match(fs.readFileSync(output, "utf8"), /fill:\/\(\^\|;\)fill:\/\.test\(g\)\?O\.fill:at\?o:f,stroke:i/u);
    assert.match(fs.readFileSync(chunkPath, "utf8"), /fill:at\?o:f,stroke:i/u);
    for (const changed of ["changed renderer", "fill:at?o:f,stroke:i fill:at?o:f,stroke:i"]) {
      fs.writeFileSync(chunkPath, changed);
      assert.throws(() => vendor(root, fs), /ER renderer compatibility input changed/u);
    }
    fs.rmSync(chunkPath);
    assert.throws(() => vendor(root, fs), /ENOENT/u);
  }));
void test("source and release builds select targets, checksums and stop on build failures", () =>
  scratch((root, fs) => {
    /** @type {Array<{command: string, args: string[], opts: import("node:child_process").SpawnSyncOptions}>} */
    const calls = [];
    /** @type {NonNullable<Parameters<typeof checked>[3]>} */
    const run = (command, args, opts) => {
      calls.push({ args, command, opts });
      if (args.includes("-o")) {
        const output = args[args.indexOf("-o") + 1];
        assert.ok(output, "Expected build output path");
        fs.writeFileSync(output, "synthetic executable");
      }
      return { status: 0 };
    };
    fs.mkdirSync(nodePath.join(root, "build"));
    build(root, run, "darwin", "x64", {});
    build(root, run, "linux", "arm64", {});
    release(root, run, fs, {});
    const [darwin, linux] = calls;
    assert.ok(darwin?.opts.env);
    assert.ok(linux?.opts.env);
    assert.equal(darwin.opts.env.GOARCH, "amd64");
    assert.equal(linux.opts.env.GOARCH, "arm64");
    const checksums = fs.readFileSync(nodePath.join(root, "dist/checksums.txt"), "utf8");
    assert.equal(checksums.trim().split("\n").length, EXPECTED_RELEASE_ARCHIVES);
    assert.match(checksums, /media-glance_v0\.6\.0_linux_arm64/u);
    assert.throws(() => release(root, () => ({ status: 3 }), fs, {}), /exited 3/u);
  }));
void test("test targets run their entries in order with fresh reports and refuse a missing report", () =>
  scratch((root, fs) => {
    vendorFixture(fs, root);
    /** @type {Array<{command: string, args: string[], opts: import("node:child_process").SpawnSyncOptions}>} */
    const calls = [];
    /** @type {NonNullable<Parameters<typeof checked>[3]>} */
    const run = (command, args, opts) => {
      calls.push({ args, command, opts });
      if (command === "unshare") {
        return { status: 1, stdout: "" };
      }
      if (args.includes("-o")) {
        const output = args[args.indexOf("-o") + 1];
        assert.ok(output, "Expected build output path");
        fs.writeFileSync(output, "synthetic");
      }
      if (
        (command === "go" && args.includes("-coverprofile=.coverage/go.out")) ||
        args.includes("test/lua/unit.lua") ||
        args.includes("c8")
      ) {
        reports(fs, root);
      }
      return {
        status: 0,
        stdout: command === "nvim" ? "/synthetic/runtime" : "",
      };
    };
    const io = dispatchIo(fs, { out: mock.fn() });
    dispatch("test-quick", root, run, io, clock);
    /**
     * @param {(call: (typeof calls)[number]) => boolean} predicate
     * @returns {number} The matching call index.
     */
    const at = (predicate) => calls.findIndex((call) => predicate(call));
    const quick = [
      at((call) => call.args.includes("oxlint")),
      at((call) => call.args.includes("-coverprofile=.coverage/go.out")),
      at((call) => call.args.includes("test/lua/unit.lua")),
      at((call) => call.args.includes("c8")),
      at((call) => call.command === "./rhino" || call.args.includes("./rhino")),
    ];
    assert.deepEqual(
      quick,
      [...quick].toSorted((a, b) => a - b)
    );
    assert.ok(
      quick.every((index) => index >= 0),
      quick.join(" ")
    );
    assert.ok(!calls.some((call) => call.args.includes("-race")));
    dispatch("test-integration", root, run, io, clock);
    dispatch("test-e2e", root, run, io, clock);
    dispatch("test-behaviour-coverage", root, run, io, clock);
    assert.ok(calls.some((call) => call.args.includes("-race")));
    assert.ok(calls.some((call) => call.args.includes("playwright")));
    assert.equal(calls.filter((call) => call.args.includes("test/lua/e2e.lua")).length, 1);
    for (const call of calls.filter((item) => item.command === "go" && item.args[0] === "test")) {
      assert.ok(call.args.includes("-count=1"), call.args.join(" "));
    }
    assert.ok(
      calls.some((call) => call.command === "pnpm" && call.args.includes("oxfmt") && call.args.includes("--check")),
      "lint-format must check formatting with oxfmt"
    );
    assert.ok(
      calls.some((call) => call.command === "bash" && call.args[0] === "-n" && call.args.includes(".husky/commit-msg")),
      "lint-format must syntax-check the commit-msg hook"
    );
    assert.ok(
      calls.some((call) => call.command === "bash" && call.args.includes("scripts/public-safety/check.sh")),
      "lint-format must syntax-check the public-safety scanner"
    );
    assert.ok(!calls.some((call) => call.args.includes("eslint")));
    assert.ok(calls.some((call) => call.args.some((arg) => arg === "test/lua/integration.lua")));
    assert.throws(
      () =>
        dispatch(
          "test-quick",
          root,
          (command) => ({
            status: 0,
            stdout: command === "gofmt" ? "main.go" : "",
          }),
          io,
          clock
        ),
      /entry lint-format failed: gofmt printed output/u
    );
    assert.throws(
      () => dispatch("test-quick", root, () => ({ status: 0, stdout: "" }), io, clock),
      /entry lint-format failed: nvim printed no VIMRUNTIME/u
    );
    assert.throws(
      () =>
        dispatch(
          "test-quick",
          root,
          (command, args) => {
            if (args.includes("-coverprofile=.coverage/go.out") || args.includes("test/lua/unit.lua")) {
              reports(fs, root);
            }
            return {
              status: args.includes("c8") ? 1 : 0,
              stdout: command === "nvim" ? "/synthetic/runtime" : "",
            };
          },
          io,
          clock
        ),
      /entry unit-js failed/u
    );
    assert.throws(
      () =>
        dispatch(
          "test-quick",
          root,
          (command) => ({
            status: 0,
            stdout: command === "nvim" ? "/synthetic/runtime" : "",
          }),
          io,
          clock
        ),
      /entry unit-go failed: go coverage report is stale|ENOENT/u
    );
    assert.throws(() => dispatch("fast", root, run, io, clock), /Unknown command/u);
    assert.throws(() => dispatch("unit", root, run, io, clock), /Unknown command/u);
    assert.throws(() => dispatch("complete", root, run, io, clock), /Unknown command/u);
    assert.throws(() => dispatch("missing", root, run, io, clock), /Unknown/u);
    let installed = false;
    dispatch("tools", root, run, io, clock, () => {
      installed = true;
      return nodePath.join(root, ".deps");
    });
    assert.ok(installed);
    /** @type {string[]} */
    const checks = [];
    dispatch(
      "vulncheck",
      root,
      (command, args) => {
        checks.push([command, ...args].join(" "));
        return { status: 0, stdout: "/toolchain\n" };
      },
      io,
      clock
    );
    assert.deepEqual(checks, ["go env GOROOT", "/repo/.deps/bin/govulncheck ./..."]);
    assert.equal(main([], root, options(run, fs)).code, 1);
    assert.equal(main(["missing"], root, options(run, fs)).code, 1);
    assert.equal(main(["test-quick", "extra"], root, options(run, fs)).code, 1);
    assert.equal(main(["setup"], root, options(run, fs)).code, 0);
  }));

await test("main reports errors and safely handles unexpected thrown values", () =>
  scratch((root, fs) => {
    for (const [thrown, message] of [
      [new Error("native failure"), "native failure"],
      [{ message: "structural failure" }, "structural failure"],
      [null, "Unexpected error"],
      [{ message: { toString: () => assert.fail("must not convert") } }, "Unexpected error"],
      [
        {
          get message() {
            throw new Error("getter failure");
          },
        },
        "Unexpected error",
      ],
    ]) {
      const run = () => {
        AbortSignal.abort(thrown).throwIfAborted();
        return ok();
      };
      assert.deepEqual(main(["setup"], root, options(run, fs)), { code: 1, error: message });
    }
  }));

void test("Go coverage merges duplicated package blocks and rejects inconsistent blocks or unexpected sources", () =>
  scratch((root, fs) => {
    source(fs, root);
    const row = "github.com/wahidyankf/media-glance/main.go:1.1,1.2";
    reports(fs, root, {
      go: `mode: set\n${row} 100 0\n${row} 100 1\n`,
    });
    assert.deepEqual(checkCoverage(root, 0, fs).go, {
      covered: 100,
      percent: 100,
      total: 100,
    });
    reports(fs, root, {
      go: `mode: set\n${row} 100 0\n${row} 99 1\n`,
    });
    assert.throws(() => checkCoverage(root, 0, fs), /Inconsistent/u);
    reports(fs, root, { go: "mode: invalid\n" });
    assert.throws(() => checkCoverage(root, 0, fs), /mode/u);
    reports(fs, root, { go: "mode: set\nother.go:1.1,1.2 1 1\n" });
    assert.throws(() => checkCoverage(root, 0, fs), /Unexpected/u);
  }));
void test("wiring writes each finding to standard output when no sink is given", () =>
  scratch((root, fs) => {
    /** @type {string[]} */
    const written = [];
    /**
     * @param {string} chunk - The text written to standard output.
     * @returns {boolean} Always true, as a write sink reports success.
     */
    const captureWrite = (chunk) => {
      written.push(chunk);
      return true;
    };
    const restore = mock.method(standardOutput, "write", captureWrite);
    try {
      assert.throws(
        () =>
          dispatch(
            "wiring",
            root,
            noSubprocess,
            dispatchIo(fs, {
              wiring: () => [
                { field: "pre-push", line: 7, message: "entry unit", path: "scripts/gates.mjs", rule: "W07" },
              ],
            }),
            clock
          ),
        /wiring: 1 finding/u
      );
    } finally {
      restore.mock.restore();
    }
    assert.deepEqual(written, ["scripts/gates.mjs:7 W07 pre-push entry unit\n"]);
  }));

void test("wiring prints each finding and fails the run, and passes when none is found", () =>
  scratch((root, fs) => {
    /** @type {string[]} */
    const lines = [];
    const finding = {
      field: "pre-push",
      line: 7,
      message: "entry unit",
      path: "scripts/gates.mjs",
      rule: "W07",
    };
    assert.throws(
      () =>
        dispatch(
          "wiring",
          root,
          noSubprocess,
          dispatchIo(fs, {
            /** @param {string} line */
            out: (line) => {
              lines.push(line);
            },
            wiring: () => [finding],
          }),
          clock
        ),
      /wiring: 1 finding/u
    );
    assert.deepEqual(lines, ["scripts/gates.mjs:7 W07 pre-push entry unit"]);
    assert.deepEqual(dispatch("wiring", root, noSubprocess, dispatchIo(fs, { wiring: () => [] }), clock), []);
    assert.throws(
      () => dispatch("wiring", root, noSubprocess, dispatchIo(fs, { out: mock.fn() }), clock),
      /wiring: \d+ finding/u
    );
  }));

void test("build, release, and browser install dispatch their commands", () =>
  scratch((root, fs) => {
    vendorFixture(fs, root);
    /** @type {Array<{command: string, args: string[], opts: import("node:child_process").SpawnSyncOptions}>} */
    const calls = [];
    /** @type {NonNullable<Parameters<typeof checked>[3]>} */
    const run = (command, args, opts) => {
      calls.push({ args, command, opts });
      if (args.includes("-o")) {
        const output = args[args.indexOf("-o") + 1];
        assert.ok(output, "Expected build output path");
        fs.writeFileSync(output, "synthetic");
      }
      return { status: 0, stdout: "" };
    };
    const io = dispatchIo(fs, {});
    dispatch("build", root, run, io, clock);
    dispatch("release", root, run, io, clock);
    dispatch("browser-install", root, run, io, clock);
    assert.ok(calls.some((call) => call.args.includes("-trimpath")));
    const install = calls.find((call) => call.args.includes("install"));
    assert.ok(install?.opts.env);
    assert.equal(install.command, "pnpm");
    assert.equal(install.opts.env.PLAYWRIGHT_BROWSERS_PATH, nodePath.join(root, ".deps/playwright"));
  }));

void test("hermetic-scan runs the scan over the repository and fails on a finding", () => {
  const specs = [
    "unit.lua",
    "core.lua",
    "installer.lua",
    "failures.lua",
    "copy.lua",
    "behaviour-unit.lua",
    "memory-host.lua",
  ];
  const lua = Object.fromEntries(specs.map((name) => [`/repo/test/lua/${name}`, ""]));
  /** @type {string[]} */
  const lines = [];
  /**
   * @param {Record<string, string>} files
   * @returns {ReturnType<typeof dispatchIo<{out: (line: string) => void}>>} The scan IO fixture.
   */
  const io = (files) => {
    const fs = memoryFs();
    for (const [path, content] of Object.entries(files)) {
      fs.mkdirSync(nodePath.dirname(path), { recursive: true });
      fs.writeFileSync(path, content);
    }
    return dispatchIo(fs, {
      /** @param {string} line */
      out: (line) => {
        lines.push(line);
      },
    });
  };
  assert.equal(
    dispatch(
      "hermetic-scan",
      "/repo",
      noSubprocess,
      io({ ...lua, "/repo/test/unit/a.test.mjs": "const x = 1;\n" }),
      clock
    ),
    0
  );
  assert.deepEqual(lines, ["hermetic scan: 7 Lua specs and 1 JavaScript unit tests are clean"]);
  lines.length = 0;
  const banned = ["Date", ".now()"].join("");
  assert.throws(
    () =>
      dispatch(
        "hermetic-scan",
        "/repo",
        noSubprocess,
        io({ ...lua, "/repo/test/unit/a.test.mjs": `const x = ${banned};\n` }),
        clock
      ),
    /hermetic-scan: findings above/u
  );
  assert.deepEqual(lines, [`test/unit/a.test.mjs:1: banned call ${["Date", ".now("].join("")} in a unit test`]);
});

void test("a unit gate entry in CI fails when the unshare probe fails, and a local run only warns", () =>
  scratch((root, fs) => {
    /** @type {string[][]} */
    const probes = [];
    /** @type {NonNullable<Parameters<typeof checked>[3]>} */
    const run = (command, argv) => {
      probes.push([command, ...argv]);
      return { status: 1, stdout: "" };
    };
    assert.throws(
      () =>
        dispatch("gate", root, run, dispatchIo(fs, { host: { ...host, env: { CI: "true" } } }), clock, undefined, [
          "pull-request",
          "--entry",
          "unit-js",
        ]),
      /entry unit-js failed: network denial unavailable in CI/u
    );
    assert.deepEqual(probes, [["unshare", "-rn", "true"]]);

    /** @type {string[]} */
    const lines = [];
    /** @param {string} line */
    const out = (line) => {
      lines.push(line);
    };
    assert.throws(
      () =>
        dispatch("gate", root, run, dispatchIo(fs, { out }), clock, undefined, ["pull-request", "--entry", "unit-js"]),
      /entry unit-js failed/u
    );
    assert.deepEqual(lines, ["network denial not feasible on this host"]);
  }));

await test("tools dispatch uses the current host when no host override is supplied", () => {
  /** @type {string[]} */
  const roots = [];
  dispatch("tools", "/fixture", undefined, undefined, undefined, (root) => {
    roots.push(root);
    return `${root}/.deps`;
  });
  assert.deepEqual(roots, ["/fixture"]);
});

await test("pre-push rejects a merge-base result that is not text", () =>
  scratch((root, fs) => {
    const local = "a".repeat(SHA_LENGTH);
    const zero = "0".repeat(SHA_LENGTH);
    const io = { ...fs, readStdin: () => `refs/heads/new ${local} refs/heads/new ${zero}\n` };
    for (const stdout of [undefined, null, Buffer.from("not text")]) {
      assert.throws(
        () =>
          dispatch("gate", root, () => ({ status: 0, stdout }), io, Date.now, undefined, [
            "pre-push",
            "--push-updates-stdin",
          ]),
        /git merge-base returned no text output/u
      );
    }
  }));

await test("pre-push scans a new branch from the trimmed merge-base", () =>
  scratch((root, fs) => {
    const local = "a".repeat(SHA_LENGTH);
    const base = "b".repeat(SHA_LENGTH);
    const zero = "0".repeat(SHA_LENGTH);
    const io = { ...fs, readStdin: () => `refs/heads/new ${local} refs/heads/new ${zero}\n` };
    /** @type {Array<{command: string, args: string[], options: import("node:child_process").SpawnSyncOptions}>} */
    const calls = [];
    dispatch(
      "gate",
      root,
      (command, args, processOptions) => {
        calls.push({ args, command, options: processOptions });
        return { status: 0, stdout: command === "git" ? ` ${base}\n` : "" };
      },
      io,
      Date.now,
      undefined,
      ["pre-push", "--push-updates-stdin"]
    );
    const git = calls.find((call) => call.command === "git");
    assert.ok(git);
    assert.deepEqual(git.args, ["merge-base", local, "origin/main"]);
    assert.equal(git.options.cwd, root);
    assert.equal(git.options.encoding, "utf8");
    const scan = calls.find((call) => call.command.endsWith("public-safety/check.sh"));
    assert.ok(scan?.options.env);
    assert.equal(scan.options.env.PUBLIC_SAFETY_BASE, base);
    assert.equal(scan.options.env.PUBLIC_SAFETY_HEAD, local);
  }));
