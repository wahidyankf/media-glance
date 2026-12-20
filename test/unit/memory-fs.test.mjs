import assert from "node:assert/strict";
import test from "node:test";
import { memoryFs } from "./memory-fs.mjs";

await test("memory filesystem preserves binary copies and reports missing reads and copies", () => {
  const fs = memoryFs();
  fs.mkdirSync("/repo");
  assert.throws(() => fs.readFileSync("/repo/missing"), { code: "ENOENT" });
  assert.throws(() => fs.cpSync("/repo/missing", "/repo/copy"), { code: "ENOENT" });
  const original = Buffer.from("00ff41", "hex");
  fs.writeFileSync("/repo/value", original);
  fs.cpSync("/repo/value", "/repo/copy");
  const binary = fs.readFileSync("/repo/value");
  assert.deepEqual(binary, original);
  binary[0] = 1;
  assert.deepEqual(fs.readFileSync("/repo/value"), original);
  assert.deepEqual(fs.readFileSync("/repo/copy"), original);
  assert.equal(fs.readFileSync("/repo/copy", "hex"), "00ff41");
});
