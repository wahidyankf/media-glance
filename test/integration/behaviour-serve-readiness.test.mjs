import assert from "node:assert/strict";
import { once } from "node:events";
import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { goaStart } from "#test/browser/behaviour-serve-support.mjs";

const executableMode = 0o755;
const failedExit = 7;

await test("malformed readiness stops the owned child and releases workspace, state, and prepared resources", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "media-goa-readiness-test-"));
  const scratchBase = path.join(root, "scratch");
  const binary = path.join(root, "malformed-viewer.mjs");
  /** @type {import("node:child_process").ChildProcessWithoutNullStreams | undefined} */
  let child;
  let cleaned = false;
  await mkdir(scratchBase);
  await writeFile(
    binary,
    '#!/usr/bin/env node\nprocess.on("SIGTERM",()=>{});\nconsole.log(JSON.stringify({url:42,instance:"bad"}));\nsetInterval(()=>{},1000);\n'
  );
  await chmod(binary, executableMode);
  try {
    await assert.rejects(
      goaStart(
        {
          prepare: async () => [
            async () => {
              cleaned = true;
            },
          ],
        },
        {
          binary,
          onSpawn: (spawned) => {
            child = spawned;
          },
          scratchBase,
        }
      ).then(async (server) => {
        await server.stop();
        throw new Error("fixture unexpectedly accepted readiness");
      }),
      /Invalid viewer readiness/u
    );
    assert.ok(child, "Expected the owned child");
    assert.equal(child.signalCode, "SIGKILL");
    assert.equal(cleaned, true);
    assert.deepEqual(await readdir(scratchBase), []);
  } finally {
    if (child?.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill("SIGKILL");
      await exited;
    }
    await rm(root, { force: true, recursive: true });
  }
});

await test("early child exit releases its prepared resources and owned directories", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "media-goa-early-test-"));
  const scratchBase = path.join(root, "scratch");
  const binary = path.join(root, "early-viewer.mjs");
  /** @type {import("node:child_process").ChildProcessWithoutNullStreams | undefined} */
  let child;
  let cleaned = false;
  await mkdir(scratchBase);
  await writeFile(binary, "#!/usr/bin/env node\nprocess.exit(7);\n");
  await chmod(binary, executableMode);
  try {
    await assert.rejects(
      goaStart(
        {
          prepare: async () => [
            async () => {
              cleaned = true;
            },
          ],
        },
        {
          binary,
          onSpawn: (spawned) => {
            child = spawned;
          },
          scratchBase,
        }
      ).then(async (server) => {
        await server.stop();
        throw new Error("fixture unexpectedly accepted early exit");
      }),
      /viewer exited before readiness/u
    );
    assert.ok(child, "Expected the owned child");
    assert.equal(child.exitCode, failedExit);
    assert.equal(cleaned, true);
    assert.deepEqual(await readdir(scratchBase), []);
  } finally {
    if (child?.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill("SIGKILL");
      await exited;
    }
    await rm(root, { force: true, recursive: true });
  }
});

await test("readiness without an instance is refused and the child is stopped", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "media-goa-instance-test-"));
  const scratchBase = path.join(root, "scratch");
  const binary = path.join(root, "no-instance.mjs");
  /** @type {import("node:child_process").ChildProcessWithoutNullStreams | undefined} */
  let child;
  await mkdir(scratchBase);
  await writeFile(
    binary,
    '#!/usr/bin/env node\nconsole.log(JSON.stringify({url:"http://127.0.0.1:12345/v/test/"}));\nsetInterval(()=>{},1000);\n'
  );
  await chmod(binary, executableMode);
  try {
    await assert.rejects(
      goaStart(
        {},
        {
          binary,
          onSpawn: (spawned) => {
            child = spawned;
          },
          scratchBase,
        }
      ).then(async (server) => {
        await server.stop();
        throw new Error("fixture unexpectedly accepted missing instance");
      }),
      /Invalid viewer readiness instance/u
    );
    assert.ok(child);
    assert.notEqual(child.signalCode, null);
    assert.deepEqual(await readdir(scratchBase), []);
  } finally {
    if (child?.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill("SIGKILL");
      await exited;
    }
    await rm(root, { force: true, recursive: true });
  }
});

await test("failed setup retains a caller-owned workspace and removes owned state", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "media-goa-external-test-"));
  const workspace = path.join(root, "external");
  const scratchBase = path.join(root, "scratch");
  await mkdir(workspace);
  await mkdir(scratchBase);
  let spawned = false;
  try {
    await assert.rejects(
      goaStart(
        {
          files: { "kept.txt": "caller-owned" },
          prepare: async () => {
            throw new Error("prepare failed");
          },
          root: workspace,
        },
        {
          onSpawn: () => {
            spawned = true;
          },
          scratchBase,
        }
      ),
      /prepare failed/u
    );
    assert.equal(spawned, false);
    assert.deepEqual(await readdir(workspace), ["kept.txt"]);
    assert.deepEqual(await readdir(scratchBase), []);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

await test("a missing executable releases prepared resources and owned directories", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "media-goa-missing-test-"));
  const scratchBase = path.join(root, "scratch");
  let cleaned = false;
  await mkdir(scratchBase);
  try {
    await assert.rejects(
      goaStart(
        {
          prepare: async () => [
            async () => {
              cleaned = true;
            },
          ],
        },
        { binary: path.join(root, "missing"), scratchBase }
      ),
      { code: "ENOENT" }
    );
    assert.equal(cleaned, true);
    assert.deepEqual(await readdir(scratchBase), []);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

await test("a failing cleanup preserves startup error and still removes owned directories", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "media-goa-cleanup-test-"));
  const scratchBase = path.join(root, "scratch");
  const binary = path.join(root, "early-viewer.mjs");
  let laterCleanup = false;
  await mkdir(scratchBase);
  await writeFile(binary, "#!/usr/bin/env node\nprocess.exit(7);\n");
  await chmod(binary, executableMode);
  try {
    await assert.rejects(
      goaStart(
        {
          prepare: async () => [
            async () => {
              throw new Error("cleanup failed");
            },
            async () => {
              laterCleanup = true;
            },
          ],
        },
        { binary, scratchBase }
      ),
      (error) => {
        assert.ok(error instanceof AggregateError);
        assert.match(String(error.errors[0]), /viewer exited before readiness/u);
        assert.ok(error.errors[1] instanceof AggregateError);
        assert.match(String(error.errors[1].errors[0]), /cleanup failed/u);
        return true;
      }
    );
    assert.equal(laterCleanup, true);
    assert.deepEqual(await readdir(scratchBase), []);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});
