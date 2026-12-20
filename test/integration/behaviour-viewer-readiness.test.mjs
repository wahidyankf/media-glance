import assert from "node:assert/strict";
import { chmod, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { withBehaviourViewer } from "#test/browser/behaviour-viewer.mjs";

await test("invalid viewer readiness stops the owned child and removes its workspace", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "media-viewer-readiness-"));
  const binary = path.join(root, "fake-viewer.mjs");
  const scratchBase = path.join(root, "scratch");
  /** @type {import("node:child_process").ChildProcessWithoutNullStreams | undefined} */
  let child;
  const executableMode = 0o755;
  await writeFile(
    binary,
    "#!/usr/bin/env node\nprocess.on('SIGTERM',()=>{});\nconsole.log(JSON.stringify({url:42}));\nsetInterval(()=>{},1000);\n"
  );
  await chmod(binary, executableMode);
  try {
    await assert.rejects(
      withBehaviourViewer({ files: { "doc.md": "# Doc\n" }, initial: "doc.md" }, async () => assert.fail(), {
        binary,
        onSpawn: (spawned) => {
          child = spawned;
        },
        scratchBase,
      }),
      /Invalid viewer readiness/u
    );
    assert.ok(child, "Expected the owned child");
    assert.equal(child.signalCode, "SIGKILL");
    assert.deepEqual(await readdir(scratchBase), []);
  } finally {
    if (child?.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
    }
    await rm(root, { force: true, recursive: true });
  }
});

await test("viewer workspace is removed if fixture setup fails before spawn", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "media-viewer-setup-"));
  const scratchBase = path.join(root, "scratch");
  let spawned = false;
  try {
    await assert.rejects(
      withBehaviourViewer(
        { files: { blocked: "file", "blocked/child": "content" }, initial: "blocked" },
        async () => assert.fail(),
        {
          onSpawn: () => {
            spawned = true;
          },
          scratchBase,
        }
      )
    );
    assert.equal(spawned, false);
    assert.deepEqual(await readdir(scratchBase), []);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

await test("viewer workspace is removed if the executable is missing", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "media-viewer-exec-"));
  const scratchBase = path.join(root, "scratch");
  try {
    await assert.rejects(
      withBehaviourViewer({ files: { "doc.md": "# Doc\n" }, initial: "doc.md" }, async () => assert.fail(), {
        binary: path.join(root, "missing"),
        scratchBase,
      }),
      { code: "ENOENT" }
    );
    assert.deepEqual(await readdir(scratchBase), []);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

await test("a silent viewer times out and releases its child and workspace", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "media-viewer-silent-"));
  const binary = path.join(root, "silent.mjs");
  const scratchBase = path.join(root, "scratch");
  const executableMode = 0o755;
  const timeoutMs = 250;
  /** @type {import("node:child_process").ChildProcessWithoutNullStreams | undefined} */
  let child;
  await writeFile(binary, "#!/usr/bin/env node\nsetInterval(()=>{},1000);\n");
  await chmod(binary, executableMode);
  try {
    await assert.rejects(
      withBehaviourViewer({ files: { "doc.md": "# Doc\n" }, initial: "doc.md" }, async () => assert.fail(), {
        binary,
        onSpawn: (spawned) => {
          child = spawned;
        },
        scratchBase,
        startupTimeoutMs: timeoutMs,
      }),
      /Viewer readiness timed out/u
    );
    assert.ok(child);
    assert.notEqual(child.signalCode, null);
    assert.deepEqual(await readdir(scratchBase), []);
  } finally {
    if (child?.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
    }
    await rm(root, { force: true, recursive: true });
  }
});

await test("a throwing spawn hook retains a missing executable error and removes the workspace", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "media-viewer-hook-"));
  const scratchBase = path.join(root, "scratch");
  try {
    await assert.rejects(
      withBehaviourViewer({ files: { "doc.md": "# Doc\n" }, initial: "doc.md" }, async () => assert.fail(), {
        binary: path.join(root, "missing"),
        onSpawn: () => {
          throw new Error("observer failed");
        },
        scratchBase,
      }),
      (error) => {
        assert.ok(error instanceof AggregateError);
        assert.ok(error.errors.some((item) => item instanceof Error && item.message === "observer failed"));
        assert.ok(error.errors.some((item) => item instanceof Error && "code" in item && item.code === "ENOENT"));
        return true;
      }
    );
    assert.deepEqual(await readdir(scratchBase), []);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});
