import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

// The CLI entry runs as a real process, the only place its process exit status is set.
await test("CLI invalid usage produces failure status and diagnostic", () => {
  const result = spawnSync(process.execPath, ["scripts/cli.mjs"], {
    encoding: "utf8",
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Usage/u);
});
