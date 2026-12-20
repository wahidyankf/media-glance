import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createFixture } from "#test/browser/process.mjs";

const expectedExitCode = 3;
const startupDeadlineMs = 1000;

await test("fixture exit before readiness rejects startup and cleanup finishes without waiting for another exit", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "media-glance-startup-"));
  const script = path.join(root, "exit.mjs");
  writeFileSync(script, "process.exitCode=3;\n");
  const started = Date.now();
  const fixture = createFixture("unused", {
    deadline: 200,
    killWait: 40,
    script,
    termWait: 20,
    timeout: startupDeadlineMs,
  });
  try {
    await assert.rejects(fixture.ready, /before readiness/u);
    const stopped = await fixture.stop();
    assert.equal(stopped.code, expectedExitCode);
    assert.ok(Date.now() - started < startupDeadlineMs);
    await fixture.stop();
  } finally {
    await fixture.stop();
    rmSync(root, { force: true, recursive: true });
  }
});
await test("an unresponsive owned fixture receives bounded escalation and leaves no running process", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "media-glance-hung-"));
  const script = path.join(root, "hung.mjs");
  writeFileSync(
    script,
    'process.on("SIGTERM",()=>{});console.log(JSON.stringify({fixtureUrl:"http://127.0.0.1:1/"}));setInterval(()=>{},1000);\n'
  );
  const fixture = createFixture("unused", {
    deadline: 200,
    killWait: 40,
    script,
    termWait: 20,
    timeout: startupDeadlineMs,
  });
  try {
    await fixture.ready;
    const stopped = await fixture.stop();
    assert.equal(stopped.signal, "SIGKILL");
    assert.equal(fixture.child.signalCode, "SIGKILL");
  } finally {
    await fixture.stop();
    rmSync(root, { force: true, recursive: true });
  }
});

await test("fixture rejects a readiness message with a non-string URL", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "media-glance-invalid-ready-"));
  const script = path.join(root, "invalid.mjs");
  writeFileSync(script, "console.log(JSON.stringify({fixtureUrl:42}));setInterval(()=>{},1000);\n");
  const fixture = createFixture("unused", {
    deadline: 200,
    killWait: 40,
    script,
    termWait: 20,
    timeout: startupDeadlineMs,
  });
  try {
    await assert.rejects(fixture.ready, /invalid fixture readiness/u);
  } finally {
    await fixture.stop();
    rmSync(root, { force: true, recursive: true });
  }
});
