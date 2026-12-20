import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";

// goaStart runs the built viewer over a workspace (fresh unless root is given) and returns its ready record.
/**
 * @param {{root?: string, files?: Record<string, string | Uint8Array>, dirs?: string[], initial?: string,
 *   prepare?: (root: string) => Promise<Array<() => Promise<void>>>}} [options]
 */
export async function goaStart({ root = "", files = {}, dirs = [], initial = "", prepare = async () => [] } = {}) {
  const owned = root === "";
  const workspace = owned ? await mkdtemp(join(tmpdir(), "goa-root-")) : root;
  const state = await mkdtemp(join(tmpdir(), "goa-state-"));
  for (const dir of dirs) await mkdir(join(workspace, dir), { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    await mkdir(dirname(join(workspace, name)), { recursive: true });
    await writeFile(join(workspace, name), content);
  }
  const cleanups = await prepare(workspace);
  const args = ["serve", "--root", workspace, "--state-dir", state, "--owner-pid", String(process.pid)];
  if (initial) args.push("--initial-file", initial.startsWith("/") ? initial : join(workspace, initial));
  const child = spawn(resolve("build/media-glance"), args, {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const lines = createInterface({ input: child.stdout });
  const ready = await new Promise((resolveReady, rejectReady) => {
    child.once("exit", () => rejectReady(new Error("serve exited before its ready record")));
    lines.once("line", (line) => resolveReady(JSON.parse(line)));
  });
  return {
    ready,
    root: workspace,
    async stop() {
      lines.close();
      let code = child.exitCode;
      if (code === null) {
        const exited = once(child, "exit");
        child.stdin.end();
        [code] = await exited;
      }
      for (const cleanup of cleanups) await cleanup();
      await rm(state, { recursive: true, force: true });
      if (owned) await rm(workspace, { recursive: true, force: true });
      return code;
    },
  };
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
