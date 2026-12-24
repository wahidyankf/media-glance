import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import test from "node:test";

// The CLI entry runs as a real process, the only place its process exit status is set.
await test("CLI invalid usage produces failure status and diagnostic", () => {
  const result = spawnSync(process.execPath, ["scripts/cli.mjs"], {
    encoding: "utf8",
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Usage/u);
});

await test("a closed stderr keeps the invalid-usage exit without an uncaught pipe error", async () => {
  const preload = String.raw`process.on("uncaughtExceptionMonitor",()=>process.stdout.write("UNCAUGHT\n"));
await new Promise(resolve=>{process.stdin.once("end",resolve);process.stdin.resume()})`;
  const child = spawn(
    process.execPath,
    ["--import", `data:text/javascript,${encodeURIComponent(preload)}`, "scripts/cli.mjs"],
    {
      stdio: ["pipe", "pipe", "pipe"],
    }
  );
  let output = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    output += chunk;
  });
  /** @type {Promise<number | null>} */
  const exit = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  /** @type {Promise<void>} */
  const stderrClosed = new Promise((resolve) => {
    child.stderr.once("close", resolve);
  });
  child.stderr.destroy();
  await stderrClosed;
  child.stdin.end();
  assert.equal(await exit, 1);
  assert.equal(output, "");
});
