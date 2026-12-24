import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { dispatch } from "#scripts/tooling.mjs";

await test("a gate uses host filesystem defaults when injected IO omits them", () => {
  const root = mkdtempSync(path.join(tmpdir(), "media-glance-dispatch-"));
  try {
    assert.throws(
      () =>
        dispatch("gate", root, (command) => ({ status: command === "go" ? 1 : 0 }), {}, Date.now, undefined, [
          "pull-request",
          "--entry",
          "unit-go",
        ]),
      /entry unit-go failed: go exited 1/u
    );
    assert.ok(existsSync(path.join(root, ".coverage")), "The default mkdir created the coverage directory");
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
