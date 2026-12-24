import assert from "node:assert/strict";
import test from "node:test";
import { vulncheck } from "#scripts/tools.mjs";

await test("vulncheck rejects a missing GOROOT before launching the scanner", () => {
  for (const stdout of [null, "", "relative/go"]) {
    let calls = 0;
    const run = () => {
      calls++;
      return { status: 0, stdout };
    };
    assert.throws(() => vulncheck("/repo", { env: {}, run }), TypeError);
    assert.equal(calls, 1);
  }
});
