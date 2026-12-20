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

await test("recursive removal invalidates mode metadata and leaves sibling files alone", () => {
  const fs = memoryFs();
  fs.mkdirSync("/repo/removed", { recursive: true });
  fs.mkdirSync("/repo/kept");
  fs.writeFileSync("/repo/removed/value", "removed");
  fs.writeFileSync("/repo/kept/value", "kept");
  const mode = 0o755;
  fs.chmodSync("/repo/removed/value", mode);
  fs.chmodSync("/repo/kept/value", mode);
  fs.rmSync("/repo/removed", { recursive: true });
  assert.equal(fs.existsSync("/repo/removed/value"), false);
  assert.equal(fs.modeOf("/repo/removed/value"), undefined);
  assert.equal(fs.readFileSync("/repo/kept/value", "utf8"), "kept");
  assert.equal(fs.modeOf("/repo/kept/value"), mode);
});
