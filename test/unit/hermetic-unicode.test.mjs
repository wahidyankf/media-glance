import assert from "node:assert/strict";
import test from "node:test";
import { scanSource } from "#scripts/hermetic-scan.mjs";

await test("The hermetic scan detects banned calls after Unicode text and skips comment lines", () => {
  const call = `${["Date", "now"].join(".")}()`;
  const match = call.slice(0, -1);
  const source = [`// 😀 ${call}`, `😀${call}`, `\uD800${call}`].join("\n");
  assert.deepEqual(scanSource("example.mjs", source, "js"), [
    { call: match, line: 2, path: "example.mjs" },
    { call: match, line: 3, path: "example.mjs" },
  ]);
});
