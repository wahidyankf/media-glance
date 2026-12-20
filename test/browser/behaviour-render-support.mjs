import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";

// One pixel of real PNG bytes, so workspace and remote images load as images.
export const behaviourRenderPixel = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64"
);

const FENCE = "```";
/**
 * @param {number} bytes
 * @param {string} fill
 * @returns {string} The repeated fixture text.
 */
const behaviourRenderKiB = (bytes, fill) => fill.repeat(bytes);
const behaviourRenderHead = "package main\n//";
const behaviourRenderExact =
  behaviourRenderHead + behaviourRenderKiB(128 * 1024 - behaviourRenderHead.length - 1, "x") + "\n";

export const behaviourRenderFiles = {
  "notes.md":
    "# Notes heading\n\nBody with **bold** text.\n\n| Name | Value |\n|---|---|\n| one | 1 |\n\n- [x] shipped\n\n~~struck text~~\n\n## Plan Anchor\n",
  "guide.markdown": "# Guide heading\n\nGuide body.\n",
  "plan.md": "# Plan heading\n\nPlan body.\n",
  "notes/todo.md": "# Todo heading\n\nTodo body.\n",
  "docs/guide.md": "[Up](../plan.md)\n\n[Root](/notes/todo.md)\n\n![Logo](../img/logo.png)\n",
  "img/logo.png": behaviourRenderPixel,
  "links.md":
    "[Plan](plan.md)\n\n[Bad](javascript:alert(1))\n\n[Mail](mailto:team@example.org)\n\n[Read over HTTP](http://docs.example.org/page)\n\n[Read over HTTPS](https://docs.example.org/page)\n\n![Remote](https://images.example.org/chart.png)\n",
  "main.go": 'package main\r\n\r\nfunc main() {\r\n\tprintln("hello")\r\n}\r\n',
  "exact.go": behaviourRenderExact,
  "over.go": behaviourRenderExact + "x",
  "binary.go": Buffer.from([0x70, 0x6b, 0x67, 0x20, 0xff, 0xfe, 0x0a]),
  "fences.md": "```go\nfunc main() {}\n```\n\n```no-such-language\n<safe>\n```\n",
  "budget.md":
    FENCE +
    "go\n" +
    behaviourRenderKiB(120 * 1024, "a") +
    "\n" +
    FENCE +
    "\n\n" +
    FENCE +
    "go\n" +
    behaviourRenderKiB(16 * 1024, "b") +
    "\n" +
    FENCE +
    "\n",
  "copy.md": '```http\nGET /notes?x=1&y=2\n\t{"label":"<safe>"}\n```\n',
  "notes.txt": "plain notes\n\tindented line\n",
  "inline.md": "Inline `code` here.\n\n```mermaid\nflowchart LR\n  A --> B\n```\n",
  "diagram.md": "```mermaid\nflowchart LR\n  A[Start] --> B[End]\n```\n",
  "diagrams2.md":
    "```mermaid\nflowchart LR\n  A[First] --> B\n```\n\n" + "```mermaid\nflowchart LR\n  C[Second] --> D\n```\n",
  "no-diagram.md": "# Plain page\n\nNo diagram here.\n",
  "strict.md": "```mermaid\nflowchart LR\n  A[\"<img src=x onerror='globalThis.mgRenderPwned = true'>\"] --> B\n```\n",
  "broken.md": "```mermaid\nnot a diagram !!!\n```\n",
  "math.md": '```mermaid\nflowchart LR\n  A["$$x^2 + 1$$"] --> B\n```\n',
  "dollar.md": "Formula $x^2$ here.\n",
};

/**
 * @param {string} line
 * @returns {{url: string}} The viewer readiness record.
 */
export function parseRenderReadiness(line) {
  /** @type {unknown} */
  const record = JSON.parse(line);
  if (
    typeof record !== "object" ||
    record === null ||
    !("url" in record) ||
    typeof record.url !== "string" ||
    record.url.length === 0
  ) {
    throw new Error("Invalid viewer readiness record");
  }
  const address = new URL(record.url);
  if (address.protocol !== "http:" || address.hostname !== "127.0.0.1") {
    throw new Error("Invalid viewer readiness URL");
  }
  return { ...record, url: record.url };
}

// Starts the built viewer on a workspace written under test-results, and returns its readiness URL.
/**
 * @param {Record<string, string | Uint8Array>} files
 * @param {{binary?: string, scratchBase?: string, onSpawn?: (child: import("node:child_process").ChildProcessWithoutNullStreams) => void}} [options]
 */
export async function behaviourRenderStart(files = behaviourRenderFiles, options = {}) {
  const scratchBase = options.scratchBase ?? resolve("test-results");
  await mkdir(scratchBase, { recursive: true });
  const scratch = await mkdtemp(join(scratchBase, "behaviour-render-"));
  const root = join(scratch, "workspace");
  const state = join(scratch, "state");
  /** @type {import("node:child_process").ChildProcessWithoutNullStreams | undefined} */
  let child;
  /** @type {import("node:readline").Interface | undefined} */
  let lines;
  const cleanup = async () => {
    /** @type {unknown[]} */
    const failures = [];
    try {
      lines?.close();
      if (child && typeof child.pid === "number" && child.exitCode === null && child.signalCode === null) {
        const exited = once(child, "exit");
        child.kill("SIGTERM");
        const escalation = setTimeout(() => child?.kill("SIGKILL"), 1000);
        try {
          await exited;
        } finally {
          clearTimeout(escalation);
        }
      }
    } catch (error) {
      failures.push(error);
    }
    if (!child || typeof child.pid !== "number" || child.exitCode !== null || child.signalCode !== null) {
      try {
        await rm(scratch, { recursive: true, force: true });
      } catch (error) {
        failures.push(error);
      }
    } else {
      failures.push(new Error(`Viewer may still run; retained workspace: ${scratch}`));
    }
    if (failures.length > 0) {
      throw new AggregateError(failures, "Could not completely clean the render fixture");
    }
  };
  try {
    await mkdir(root, { recursive: true });
    await mkdir(state, { recursive: true });
    for (const [name, content] of Object.entries(files)) {
      const path = join(root, name);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, content);
    }
    const initial = await realpath(join(root, "no-diagram.md"));
    child = spawn(
      options.binary ?? resolve("build/media-glance"),
      [
        "serve",
        "--root",
        await realpath(root),
        "--owner-pid",
        String(process.pid),
        "--state-dir",
        state,
        "--initial-file",
        initial,
      ],
      { stdio: ["pipe", "pipe", "pipe"] }
    );
    lines = createInterface({ input: child.stdout });
    const ownedChild = child;
    const ownedLines = lines;
    options.onSpawn?.(ownedChild);
    /** @type {Promise<{url: string}>} */
    const readiness = new Promise((resolveReady, reject) => {
      ownedChild.once("exit", () => reject(new Error("viewer exited before readiness")));
      ownedChild.once("error", reject);
      ownedLines.once("line", (line) => {
        try {
          resolveReady(parseRenderReadiness(line));
        } catch (error) {
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      });
    });
    const ready = await readiness;
    return {
      url: ready.url,
      /** @param {string} file */
      address(file) {
        const address = new URL(ready.url);
        address.searchParams.set("file", file);
        return address.href;
      },
      stop: cleanup,
    };
  } catch (error) {
    try {
      await cleanup();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "Render fixture setup and cleanup failed");
    }
    throw error;
  }
}
