import assert from "node:assert/strict";
import test from "node:test";
import { hermeticFindings, luaUnitSpecs, runScan, scanSource } from "#scripts/hermetic-scan.mjs";

// Banned text is joined from parts, so this file never holds a literal banned call for the scan to flag.
/**
 * @param {...string} parts
 * @returns {string} The assembled source text.
 */
const call = (...parts) => parts.join("");

/**
 * @param {Record<string, string>} files
 * @returns {Parameters<typeof hermeticFindings>[0]} The in-memory scan IO.
 */
function fakeIo(files) {
  return {
    listDir(directory) {
      const prefix = `${directory}/`;
      return Object.keys(files)
        .filter((path) => path.startsWith(prefix))
        .map((path) => path.slice(prefix.length))
        .filter((name) => !name.includes("/"));
    },
    readText(path) {
      const value = files[path];
      if (!Object.hasOwn(files, path) || value === undefined) {
        throw new Error(`no fixture for ${path}`);
      }
      return value;
    },
  };
}

/**
 * @param {Record<string, string>} [overrides]
 * @returns {Record<string, string>} The Lua spec contents.
 */
function luaSpecs(overrides = {}) {
  /** @type {Record<string, string>} */
  const files = {};
  for (const spec of luaUnitSpecs) {
    files[spec] = "";
  }
  return { ...files, ...overrides };
}

void test("the Lua unit specs are the seven unit files, and the runner is not among them", () => {
  assert.deepEqual(luaUnitSpecs, [
    "test/lua/unit.lua",
    "test/lua/core.lua",
    "test/lua/installer.lua",
    "test/lua/failures.lua",
    "test/lua/copy.lua",
    "test/lua/behaviour-unit.lua",
    "test/lua/memory-host.lua",
  ]);
  assert.equal(luaUnitSpecs.includes("test/lua/runner.lua"), false);
});

void test("a Lua spec that calls io or os is a finding that names the path, the line, and the call", () => {
  const io = fakeIo(
    luaSpecs({
      "test/lua/core.lua": "local ok = true\nlocal f = io.open('x')\n",
    })
  );
  assert.deepEqual(hermeticFindings(io), [{ call: "io.open", line: 2, path: "test/lua/core.lua" }]);
  const osUse = fakeIo(luaSpecs({ "test/lua/copy.lua": "print(os.getenv('HOME'))" }));
  assert.deepEqual(hermeticFindings(osUse), [{ call: "os.getenv", line: 1, path: "test/lua/copy.lua" }]);
});

void test("a dotted call of a real host API is a finding, while an assignment of a stub is allowed", () => {
  const lines = [
    "vim.uv.fs_stat = function(path) return {} end",
    "vim.fn.getcwd = function() return '/' end",
    "host:override('vim.uv.fs_chmod', function() end)",
    "local stat = vim.uv.fs_stat(path)",
    "local cwd = vim.fn.getcwd()",
    "vim.fn.writefile({ 'x' }, 'file')",
    "vim.system({ 'ls' })",
    "vim.wait(10)",
    "vim.cmd.edit('file')",
    "vim.cmd('edit file')",
    "vim.loop.now()",
  ];
  const firstRealCallLine = 4;
  const found = scanSource("test/lua/core.lua", lines.join("\n"), "lua");
  assert.deepEqual(
    found.map((finding) => [finding.line, finding.call]),
    [
      "vim.uv.fs_stat(",
      "vim.fn.getcwd(",
      "vim.fn.writefile(",
      "vim.system(",
      "vim.wait(",
      "vim.cmd.edit",
      "vim.cmd('edit",
      "vim.loop.now(",
    ].map((callText, index) => [firstRealCallLine + index, callText])
  );
});

void test("comment lines are not scanned", () => {
  const io = fakeIo(
    luaSpecs({
      "test/lua/unit.lua": "-- io.open is not called here\n--[[ os.exit() ]]\n",
    })
  );
  assert.deepEqual(hermeticFindings(io), []);
});

void test("the runner and the integration specs are outside the scan", () => {
  const io = fakeIo({
    ...luaSpecs(),
    "test/lua/integration.lua": "os.execute('true')\n",
    "test/lua/runner.lua": "local f = io.open('.coverage/lua.json')\n",
  });
  assert.deepEqual(hermeticFindings(io), []);
});

void test("a JavaScript unit test that reads the clock, randomness, or process ID is a finding", () => {
  const io = fakeIo({
    ...luaSpecs(),
    "test/unit/clock.test.mjs": `const a = ${call("Date", ".now()")};\nconst b = ${call("new ", "Date(0)")};\n`,
    "test/unit/id.test.mjs": `const e = ${call("crypto", ".random", "UUID()")};\nconst f = ${call("crypto", ".randomBytes(4)")};\n`,
    "test/unit/memory-fs.mjs": `const i = ${call("Date", ".now();")}\n`,
    "test/unit/ok.test.mjs": "const g = now();\nconst h = new Map();\n",
    "test/unit/random.test.mjs": `const c = ${call("Math", ".random()")};\nconst d = ${call("perf", "ormance", ".now()")};\n`,
  });
  const secondCallLine = 2;
  assert.deepEqual(
    hermeticFindings(io).map((finding) => [finding.path, finding.line, finding.call]),
    [
      ["test/unit/clock.test.mjs", 1, call("Date", ".now(")],
      ["test/unit/clock.test.mjs", secondCallLine, call("new ", "Date(")],
      ["test/unit/id.test.mjs", 1, call("crypto", ".random", "UUID(")],
      ["test/unit/id.test.mjs", secondCallLine, call("crypto", ".randomBytes(")],
      ["test/unit/random.test.mjs", 1, call("Math", ".random(")],
      ["test/unit/random.test.mjs", secondCallLine, call("perf", "ormance", ".now(")],
    ]
  );
});

void test("runScan prints one line per finding and fails, or prints a summary and passes", () => {
  /** @type {string[]} */
  const dirty = [];
  const failed = runScan(fakeIo(luaSpecs({ "test/lua/core.lua": "io.open('x')\n" })), (line) => dirty.push(line));
  assert.equal(failed, 1);
  assert.deepEqual(dirty, ["test/lua/core.lua:1: banned call io.open in a unit test"]);

  /** @type {string[]} */
  const clean = [];
  const passed = runScan(fakeIo(luaSpecs()), (line) => clean.push(line));
  assert.equal(passed, 0);
  assert.deepEqual(clean, ["hermetic scan: 7 Lua specs and 0 JavaScript unit tests are clean"]);
});
