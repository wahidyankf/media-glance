import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

await test("browser fixture rejects malformed viewer readiness and cleans its owned child", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "media-glance-viewer-invalid-"));
  const binary = path.join(root, "viewer.mjs");
  const executableMode = 0o755;
  writeFileSync(
    binary,
    '#!/usr/bin/env node\nconsole.log(JSON.stringify({url:42,port:1}));\nprocess.stdin.resume();process.stdin.once("end",()=>process.exit(0));\n'
  );
  chmodSync(binary, executableMode);
  const fixture = createFixture(binary);
  try {
    await assert.rejects(
      fixture.ready.then(async () => {
        await fixture.stop();
        throw new Error("fixture unexpectedly accepted malformed viewer readiness");
      }),
      /Invalid viewer readiness/u
    );
    const stopped = await fixture.stop();
    assert.equal(stopped.cleanup?.cleanup, "complete");
    assert.notEqual(stopped.code, 0);
  } finally {
    await fixture.stop();
    rmSync(root, { force: true, recursive: true });
  }
});

await test("browser fixture refuses a non-numeric viewer port and cleans its child", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "media-glance-port-invalid-"));
  const binary = path.join(root, "viewer.mjs");
  const executableMode = 0o755;
  writeFileSync(
    binary,
    '#!/usr/bin/env node\nconsole.log(JSON.stringify({url:"http://127.0.0.1:12345/v/test/",port:"wrong"}));\nprocess.stdin.resume();process.stdin.once("end",()=>process.exit(0));\n'
  );
  chmodSync(binary, executableMode);
  const fixture = createFixture(binary);
  try {
    await assert.rejects(
      fixture.ready.then(async () => {
        await fixture.stop();
        throw new Error("fixture unexpectedly accepted malformed viewer port");
      }),
      /Invalid viewer readiness port/u
    );
    const stopped = await fixture.stop();
    assert.equal(stopped.cleanup?.cleanup, "complete");
    assert.notEqual(stopped.code, 0);
  } finally {
    await fixture.stop();
    rmSync(root, { force: true, recursive: true });
  }
});
