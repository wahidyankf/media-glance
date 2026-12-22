import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const FIXTURE_STARTUP_TIMEOUT_MS = 10_000;
const FIXTURE_TERM_WAIT_MS = 5000;
const FIXTURE_KILL_WAIT_MS = 10_000;
const FIXTURE_SHUTDOWN_DEADLINE_MS = 15_000;

/**
 * @param {string} binary
 * @param {{script?: string, timeout?: number, termWait?: number, killWait?: number, deadline?: number}} [options]
 * @returns {{child: import("node:child_process").ChildProcessWithoutNullStreams, ready: Promise<{fixtureUrl: string}>, stop: () => Promise<{cleanup: {cleanup: string} | undefined, code: number | null, signal: NodeJS.Signals | null, stderr: string}>}} The owned browser fixture and lifecycle controls.
 */
export function createFixture(
  binary,
  {
    script = fileURLToPath(new URL("./fixture.mjs", import.meta.url)),
    timeout = FIXTURE_STARTUP_TIMEOUT_MS,
    termWait = FIXTURE_TERM_WAIT_MS,
    killWait = FIXTURE_KILL_WAIT_MS,
    deadline = FIXTURE_SHUTDOWN_DEADLINE_MS,
  } = {}
) {
  const child = spawn(process.execPath, [script, "--binary", binary], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stderr = "";
  /** @type {{cleanup: string} | undefined} */
  let cleanup;
  let closed = false;
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  const lines = createInterface({ input: child.stdout });
  /** @type {Promise<void>} */
  const complete = new Promise((resolve) => {
    child.once("close", () => {
      closed = true;
      resolve();
    });
  });
  /** @type {NodeJS.Timeout | undefined} */
  let startupTimer;
  /** @type {Promise<{fixtureUrl: string}>} */
  const ready = new Promise((resolve, reject) => {
    lines.on("line", (line) => {
      try {
        /** @type {unknown} */
        const data = JSON.parse(line);
        if (typeof data !== "object" || data === null) {
          return;
        }
        if ("fixtureUrl" in data) {
          if (typeof data.fixtureUrl !== "string" || data.fixtureUrl.length === 0) {
            reject(new Error("invalid fixture readiness: expected a non-empty URL"));
            return;
          }
          clearTimeout(startupTimer);
          resolve({ ...data, fixtureUrl: data.fixtureUrl });
        }
        if ("cleanup" in data && typeof data.cleanup === "string") {
          cleanup = { ...data, cleanup: data.cleanup };
        }
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
    child.once("exit", () => reject(new Error(stderr || "Fixture exited before readiness")));
    child.once("error", reject);
    startupTimer = setTimeout(() => reject(new Error("Fixture startup deadline exceeded")), timeout);
  });
  const result = () => ({
    cleanup,
    code: child.exitCode,
    signal: child.signalCode,
    stderr,
  });
  return {
    child,
    ready,
    async stop() {
      clearTimeout(startupTimer);
      if (closed) {
        lines.close();
        return result();
      }
      const running = typeof child.pid === "number" && child.exitCode === null && child.signalCode === null;
      let terminate, kill, limit;
      try {
        if (running) {
          child.stdin.end();
          terminate = setTimeout(() => child.kill("SIGTERM"), termWait);
          kill = setTimeout(() => child.kill("SIGKILL"), killWait);
        }
        await Promise.race([
          complete,
          new Promise((resolve, reject) => {
            limit = setTimeout(() => reject(new Error("Owned fixture shutdown deadline exceeded")), deadline);
          }),
        ]);
        return result();
      } finally {
        clearTimeout(terminate);
        clearTimeout(kill);
        clearTimeout(limit);
        lines.close();
      }
    },
  };
}
