import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createOwnedViewerProcess } from "./owned-viewer-process.mjs";

const VIEWER_EXIT_WAIT_MS = 1000;

/** @typedef {import("node:child_process").ChildProcessWithoutNullStreams} ViewerChild */
/** @typedef {{url: string, instance: string}} GoaReady */

// goaStart runs the built viewer over a workspace (fresh unless root is given) and returns its ready record.
/**
 * @param {{root?: string, files?: Record<string, string | Uint8Array>, dirs?: string[], initial?: string,
 *   prepare?: (root: string) => Promise<Array<() => Promise<void>>>}} [config]
 * @param {{binary?: string, scratchBase?: string, onSpawn?: (child: ViewerChild) => void}} [options]
 * @returns {Promise<{ready: GoaReady, root: string, stop: () => Promise<number | null>}>} The owned viewer.
 */
export async function goaStart(
  { root = "", files = {}, dirs = [], initial = "", prepare = async () => [] } = {},
  { binary = resolve("build/media-glance"), scratchBase = tmpdir(), onSpawn } = {}
) {
  const ownsWorkspace = root === "";
  /** @type {string | undefined} */
  let workspace;
  /** @type {string | undefined} */
  let state;
  /** @type {ReturnType<typeof createOwnedViewerProcess> | undefined} */
  let owned;
  /** @type {Array<() => Promise<void>>} */
  let cleanups = [];

  /**
   * @param {boolean} graceful
   * @returns {Promise<number | null>} The child exit code.
   */
  const cleanup = async (graceful) => {
    /** @type {unknown[]} */
    const failures = [];
    const child = owned?.child;
    if (owned && child) {
      try {
        if (graceful && child.exitCode === null && child.signalCode === null && typeof child.pid === "number") {
          const exited = once(child, "exit");
          child.stdin.end();
          /** @type {NodeJS.Timeout | undefined} */
          let timer;
          try {
            await Promise.race([
              exited,
              new Promise((resolveWait) => {
                timer = setTimeout(resolveWait, VIEWER_EXIT_WAIT_MS);
              }),
            ]);
          } finally {
            clearTimeout(timer);
          }
        }
        await owned.stop();
      } catch (error) {
        failures.push(error);
      }
    }
    const alive = child && typeof child.pid === "number" && child.exitCode === null && child.signalCode === null;
    if (alive) {
      failures.push(new Error(`Viewer may still run; retained workspace: ${workspace}`));
    } else {
      for (const release of cleanups) {
        try {
          await release();
        } catch (error) {
          failures.push(error);
        }
      }
      for (const directory of [state, ownsWorkspace ? workspace : undefined]) {
        if (directory) {
          try {
            await rm(directory, { force: true, recursive: true });
          } catch (error) {
            failures.push(error);
          }
        }
      }
    }
    if (failures.length > 0) {
      throw new AggregateError(failures, "Could not completely clean the serve fixture");
    }
    return child?.exitCode ?? null;
  };

  try {
    workspace = ownsWorkspace ? await mkdtemp(join(scratchBase, "goa-root-")) : root;
    state = await mkdtemp(join(scratchBase, "goa-state-"));
    for (const dir of dirs) {
      await mkdir(join(workspace, dir), { recursive: true });
    }
    for (const [name, content] of Object.entries(files)) {
      await mkdir(dirname(join(workspace, name)), { recursive: true });
      await writeFile(join(workspace, name), content);
    }
    cleanups = await prepare(workspace);
    const args = ["serve", "--root", workspace, "--state-dir", state, "--owner-pid", String(process.pid)];
    if (initial) {
      args.push("--initial-file", initial.startsWith("/") ? initial : join(workspace, initial));
    }
    owned = createOwnedViewerProcess({ args, binary, forwardStderr: true });
    onSpawn?.(owned.child);
    const readyRecord = await owned.ready();
    /** @type {unknown} */
    const instance = Reflect.get(readyRecord, "instance");
    if (typeof instance !== "string" || instance.length === 0) {
      throw new Error("Invalid viewer readiness instance");
    }
    const ready = { ...readyRecord, instance };
    return { ready, root: workspace, stop: () => cleanup(true) };
  } catch (error) {
    try {
      await cleanup(false);
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "Serve fixture setup and cleanup failed", {
        cause: cleanupError,
      });
    }
    if (owned?.childError && owned.childError !== error) {
      throw new AggregateError([error, owned.childError], "Serve fixture setup failed", { cause: error });
    }
    throw error;
  }
}

// goaAt resolves an API route against the viewer address, which carries the access token.
/**
 * @param {{url: string}} ready
 * @param {string} route
 * @returns {string} The token-scoped URL.
 */
export function goaAt(ready, route) {
  return new URL(route, ready.url).href;
}
