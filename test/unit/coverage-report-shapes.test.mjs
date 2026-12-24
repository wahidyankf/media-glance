import assert from "node:assert/strict";
import test from "node:test";
import { checkCoverage } from "#scripts/coverage.mjs";

const exactFloor = 99;
const belowFloor = 98;
const fractionalCount = 99.5;
const sources = { go: [], js: ["app.js"], lua: ["init.lua"] };

/** @param {unknown} report
 * @returns {NonNullable<Parameters<typeof checkCoverage>[2]>}
 */
function reader(report) {
  return {
    readFileSync: () => JSON.stringify(report),
    readdirSync: () => [],
    statSync: () => ({ mtimeMs: 1 }),
  };
}

/** @param {unknown} covered
 * @returns {object}
 */
function makeReport(covered) {
  return { "app.js": { lines: { covered, total: 100 } } };
}

await test("JavaScript coverage accepts the exact floor and rejects invalid numeric metrics", () => {
  const pass = checkCoverage("/repo", 0, reader(makeReport(exactFloor)), sources, ["js"]);
  assert.equal(pass.js?.percent, exactFloor);
  for (const value of [belowFloor, "99", -1, fractionalCount, null]) {
    assert.throws(() => checkCoverage("/repo", 0, reader(makeReport(value)), sources, ["js"]));
  }
});

await test("Lua coverage rejects malformed report shapes and accepts the exact floor", () => {
  const pass = checkCoverage("/repo", 0, reader({ files: { "init.lua": { covered: 99, total: 100 } } }), sources, [
    "lua",
  ]);
  assert.equal(pass.lua?.percent, exactFloor);
  for (const invalid of [null, {}, { files: null }, { files: { "init.lua": { covered: 101, total: 100 } } }]) {
    assert.throws(() => checkCoverage("/repo", 0, reader(invalid), sources, ["lua"]));
  }
});

await test("Coverage inventories Go, Lua, then JavaScript before reading reports", () => {
  /** @type {string[]} */
  const visited = [];
  /** @param {string} directory
   * @returns {never[]}
   */
  function listDirectory(directory) {
    visited.push(directory);
    return [];
  }
  const io = {
    readFileSync: () => "",
    readdirSync: listDirectory,
    statSync: () => {
      throw new Error("stop before report read");
    },
  };
  assert.throws(() => checkCoverage("/repo", 0, io), /stop before report read/u);
  assert.deepEqual(visited, [
    "/repo",
    "/repo/lua",
    "/repo/web",
    "/repo/scripts",
    "/repo/.pi/extensions",
    "/repo/.opencode/plugins",
  ]);
});

await test("Coverage rejects duplicate aliases for the same source", () => {
  const report = {
    "/repo/app.js": { lines: { covered: 0, total: 1 } },
    "app.js": { lines: { covered: 100, total: 100 } },
  };
  assert.throws(() => checkCoverage("/repo", 0, reader(report), sources, ["js"]), /duplicate/iu);
});

await test("Coverage rejects arrays where report objects are required", () => {
  assert.throws(
    () => checkCoverage("/repo", 0, reader({ files: [] }), sources, ["lua"]),
    /Invalid lua coverage report/u
  );
});
