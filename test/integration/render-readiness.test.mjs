import assert from "node:assert/strict";
import { chmodSync } from "node:fs";
import { chmod, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { once } from "node:events";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { behaviourRenderStart, parseRenderReadiness } from "#test/browser/behaviour-render-support.mjs";

await test("render readiness accepts a URL string and rejects malformed records", () => {
  assert.equal(
    parseRenderReadiness('{"url":"http://127.0.0.1:57300/v/token/"}').url,
    "http://127.0.0.1:57300/v/token/"
  );
  for (const line of [
    "{}",
    '{"url":42}',
    '{"url":""}',
    '{"url":"not a URL"}',
    '{"url":"https://example.test/"}',
    "null",
    "not json",
  ]) {
    assert.throws(() => parseRenderReadiness(line));
  }
});

await test("invalid renderer readiness stops its child and removes its owned workspace", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "media-render-invalid-"));
  const script = path.join(root, "fake-viewer.mjs");
  const scratchBase = path.join(root, "scratch");
  const executableMode = 0o755;
  /** @type {unknown[]} */
  const cleanupErrors = [];
  /** @type {import("node:child_process").ChildProcessWithoutNullStreams | undefined} */
  let ownedChild;
  await writeFile(
    script,
    '#!/usr/bin/env node\nprocess.on("SIGTERM",()=>{});\nconsole.log(JSON.stringify({url:42}));\nsetInterval(()=>{},1000);\n'
  );
  await chmod(script, executableMode);
  try {
    await assert.rejects(
      behaviourRenderStart(
        { "no-diagram.md": "# Fixture\n" },
        {
          binary: script,
          onSpawn: (child) => {
            ownedChild = child;
          },
          scratchBase,
        }
      ),
      /Invalid viewer readiness/u
    );
    assert.ok(ownedChild, "Expected the owned child");
    assert.equal(ownedChild.signalCode, "SIGKILL");
    assert.deepEqual(await readdir(scratchBase), []);
  } finally {
    if (ownedChild?.exitCode === null && ownedChild.signalCode === null) {
      try {
        ownedChild.kill("SIGKILL");
      } catch (error) {
        cleanupErrors.push(error);
      }
    }
    await rm(root, { force: true, recursive: true });
  }
  assert.deepEqual(cleanupErrors, []);
});

await test("a missing viewer executable removes its owned workspace", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "media-render-missing-"));
  const scratchBase = path.join(root, "scratch");
  try {
    await assert.rejects(
      behaviourRenderStart({ "no-diagram.md": "# Fixture\n" }, { binary: path.join(root, "missing"), scratchBase }),
      { code: "ENOENT" }
    );
    assert.deepEqual(await readdir(scratchBase), []);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

await test("a missing initial file removes the workspace before a child is spawned", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "media-render-setup-"));
  const scratchBase = path.join(root, "scratch");
  try {
    await assert.rejects(behaviourRenderStart({}, { scratchBase }), { code: "ENOENT" });
    assert.deepEqual(await readdir(scratchBase), []);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

await test("readiness and workspace cleanup errors are both reported", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "media-render-cleanup-"));
  const script = path.join(root, "fake-viewer.mjs");
  const scratchBase = path.join(root, "scratch");
  const executableMode = 0o755;
  const readOnlyMode = 0o555;
  /** @type {import("node:child_process").ChildProcessWithoutNullStreams | undefined} */
  let ownedChild;
  await writeFile(script, "#!/usr/bin/env node\nconsole.log(JSON.stringify({url:42}));\nsetInterval(()=>{},1000);\n");
  await chmod(script, executableMode);
  try {
    await assert.rejects(
      behaviourRenderStart(
        { "no-diagram.md": "# Fixture\n" },
        {
          binary: script,
          onSpawn: (child) => {
            ownedChild = child;
            chmodSync(scratchBase, readOnlyMode);
          },
          scratchBase,
        }
      ),
      (error) => {
        assert.ok(error instanceof AggregateError);
        assert.match(String(error.errors[0]), /Invalid viewer readiness/u);
        assert.ok(error.errors[1] instanceof AggregateError);
        return true;
      }
    );
    assert.ok(ownedChild, "Expected the owned child");
    assert.notEqual(ownedChild.signalCode, null);
    assert.notDeepEqual(await readdir(scratchBase), []);
  } finally {
    if (ownedChild?.exitCode === null && ownedChild.signalCode === null) {
      ownedChild.kill("SIGKILL");
    }
    await chmod(scratchBase, executableMode);
    await rm(root, { force: true, recursive: true });
  }
});

await test("a child error during shutdown retains the live workspace and both failures", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "media-render-exit-error-"));
  const script = path.join(root, "fake-viewer.mjs");
  const scratchBase = path.join(root, "scratch");
  const executableMode = 0o755;
  const observationFailureDelayMs = 20;
  /** @type {import("node:child_process").ChildProcessWithoutNullStreams | undefined} */
  let ownedChild;
  await writeFile(
    script,
    '#!/usr/bin/env node\nprocess.on("SIGTERM",()=>{});\nconsole.log(JSON.stringify({url:42}));\nsetInterval(()=>{},1000);\n'
  );
  await chmod(script, executableMode);
  try {
    await assert.rejects(
      behaviourRenderStart(
        { "no-diagram.md": "# Fixture\n" },
        {
          binary: script,
          onSpawn: (child) => {
            ownedChild = child;
            child.stdout.once("data", () => {
              setTimeout(
                () => child.emit("error", new Error("synthetic exit observation failure")),
                observationFailureDelayMs
              );
            });
          },
          scratchBase,
        }
      ),
      (error) => {
        assert.ok(error instanceof AggregateError);
        assert.match(String(error.errors[0]), /Invalid viewer readiness/u);
        assert.ok(error.errors[1] instanceof AggregateError);
        assert.match(String(error.errors[1]), /Could not completely clean/u);
        return true;
      }
    );
    assert.ok(ownedChild, "Expected the owned child");
    assert.equal(ownedChild.exitCode, null);
    assert.equal(ownedChild.signalCode, null);
    assert.notDeepEqual(await readdir(scratchBase), []);
  } finally {
    if (ownedChild?.exitCode === null && ownedChild.signalCode === null) {
      const exited = once(ownedChild, "exit");
      ownedChild.kill("SIGKILL");
      await exited;
    }
    await rm(root, { force: true, recursive: true });
  }
});
