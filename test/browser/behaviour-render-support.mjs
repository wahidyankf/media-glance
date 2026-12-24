import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import nodePath from "node:path";
import { createOwnedViewerProcess } from "./owned-viewer-process.mjs";
import { inOrder } from "./in-order.mjs";

export { parseRenderReadiness } from "./owned-viewer-process.mjs";

// One pixel of real PNG bytes, so workspace and remote images load as images.
export const behaviourRenderPixel = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64"
);

const FENCE = "```";
const BYTES_PER_KIB = 1024;
const EXACT_PREVIEW_KIB = 128;
const FIRST_BUDGET_BLOCK_KIB = 120;
const SECOND_BUDGET_BLOCK_KIB = 16;
// A pkg prefix followed by invalid UTF-8 and a newline.
const BINARY_GO_BYTES = Buffer.from("706b6720fffe0a", "hex");
/**
 * @param {number} bytes
 * @param {string} fill
 * @returns {string} The repeated fixture text.
 */
const behaviourRenderKiB = (bytes, fill) => fill.repeat(bytes);
const behaviourRenderHead = "package main\n//";
const behaviourRenderExact = `${behaviourRenderHead}${behaviourRenderKiB(EXACT_PREVIEW_KIB * BYTES_PER_KIB - behaviourRenderHead.length - 1, "x")}\n`;

export const behaviourRenderFiles = {
  "binary.go": Buffer.from(BINARY_GO_BYTES),
  "broken.md": "```mermaid\nnot a diagram !!!\n```\n",
  "budget.md": `${FENCE}go\n${behaviourRenderKiB(FIRST_BUDGET_BLOCK_KIB * BYTES_PER_KIB, "a")}\n${FENCE}\n\n${FENCE}go\n${behaviourRenderKiB(SECOND_BUDGET_BLOCK_KIB * BYTES_PER_KIB, "b")}\n${FENCE}\n`,
  "copy.md": '```http\nGET /notes?x=1&y=2\n\t{"label":"<safe>"}\n```\n',
  "diagram.md": "```mermaid\nflowchart LR\n  A[Start] --> B[End]\n```\n",
  "diagrams2.md":
    "```mermaid\nflowchart LR\n  A[First] --> B\n```\n\n```mermaid\nflowchart LR\n  C[Second] --> D\n```\n",
  "docs/guide.md": "[Up](../plan.md)\n\n[Root](/notes/todo.md)\n\n![Logo](../img/logo.png)\n",
  "dollar.md": "Formula $x^2$ here.\n",
  "exact.go": behaviourRenderExact,
  "fences.md": "```go\nfunc main() {}\n```\n\n```no-such-language\n<safe>\n```\n",
  "guide.markdown": "# Guide heading\n\nGuide body.\n",
  "img/logo.png": behaviourRenderPixel,
  "inline.md": "Inline `code` here.\n\n```mermaid\nflowchart LR\n  A --> B\n```\n",
  "links.md":
    "[Plan](plan.md)\n\n[Bad](javascript:alert(1))\n\n[Mail](mailto:team@example.org)\n\n[Read over HTTP](http://docs.example.org/page)\n\n[Read over HTTPS](https://docs.example.org/page)\n\n![Remote](https://images.example.org/chart.png)\n",
  "main.go": 'package main\r\n\r\nfunc main() {\r\n\tprintln("hello")\r\n}\r\n',
  "math.md": '```mermaid\nflowchart LR\n  A["$$x^2 + 1$$"] --> B\n```\n',
  "no-diagram.md": "# Plain page\n\nNo diagram here.\n",
  "notes.md":
    "# Notes heading\n\nBody with **bold** text.\n\n| Name | Value |\n|---|---|\n| one | 1 |\n\n- [x] shipped\n\n~~struck text~~\n\n## Plan Anchor\n",
  "notes.txt": "plain notes\n\tindented line\n",
  "notes/todo.md": "# Todo heading\n\nTodo body.\n",
  "over.go": `${behaviourRenderExact}x`,
  "plan.md": "# Plan heading\n\nPlan body.\n",
  "strict.md": "```mermaid\nflowchart LR\n  A[\"<img src=x onerror='globalThis.mgRenderPwned = true'>\"] --> B\n```\n",
};

// Starts the built viewer on a workspace written under test-results, and returns its readiness URL.
/**
 * @param {Record<string, string | Uint8Array>} files
 * @param {{binary?: string, scratchBase?: string, onSpawn?: (child: import("node:child_process").ChildProcessWithoutNullStreams) => void}} [options]
 * @returns {Promise<{url: string, address: (file: string) => string, stop: () => Promise<void>}>} The owned fixture and its lifecycle controls.
 */
export async function behaviourRenderStart(files = behaviourRenderFiles, options = {}) {
  const scratchBase = options.scratchBase ?? nodePath.resolve("test-results");
  await mkdir(scratchBase, { recursive: true });
  const scratch = await mkdtemp(nodePath.join(scratchBase, "behaviour-render-"));
  const root = nodePath.join(scratch, "workspace");
  const state = nodePath.join(scratch, "state");
  /** @type {ReturnType<typeof createOwnedViewerProcess> | undefined} */
  let owned;
  const cleanup = async () => {
    /** @type {unknown[]} */
    const failures = [];
    try {
      await owned?.stop();
    } catch (error) {
      failures.push(error);
    }
    const child = owned?.child;
    if (!child || typeof child.pid !== "number" || child.exitCode !== null || child.signalCode !== null) {
      try {
        await rm(scratch, { force: true, recursive: true });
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
    await inOrder(Object.entries(files), async ([name, content]) => {
      const path = nodePath.join(root, name);
      await mkdir(nodePath.dirname(path), { recursive: true });
      await writeFile(path, content);
    });
    const initial = await realpath(nodePath.join(root, "no-diagram.md"));
    const executable = options.binary ?? nodePath.resolve("build/media-glance");
    owned = createOwnedViewerProcess({
      args: [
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
      binary: executable,
    });
    options.onSpawn?.(owned.child);
    const ready = await owned.ready();
    return {
      /**
       * @param {string} file
       * @returns {string} The viewer address with the selected file.
       */
      address(file) {
        const address = new URL(ready.url);
        address.searchParams.set("file", file);
        return address.href;
      },
      stop: cleanup,
      url: ready.url,
    };
  } catch (error) {
    try {
      await cleanup();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "Render fixture setup and cleanup failed", {
        cause: cleanupError,
      });
    }
    if (owned?.childError && owned.childError !== error) {
      throw new AggregateError([error, owned.childError], "Render fixture setup failed", { cause: error });
    }
    throw error;
  }
}
