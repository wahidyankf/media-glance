import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";

const STARTUP_TIMEOUT_MS = 30_000;
const SHUTDOWN_GRACE_MS = 1000;
const SHUTDOWN_LIMIT_MS = 2000;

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

/**
 * @param {{binary: string, args: string[], forwardStderr?: boolean, startupTimeoutMs?: number}} options
 * @returns {{child: import("node:child_process").ChildProcessWithoutNullStreams,
 *   ready: () => Promise<{url: string}>, readonly childError: Error | undefined, stop: () => Promise<void>}} The owned process.
 */
export function createOwnedViewerProcess({
  binary,
  args,
  forwardStderr = false,
  startupTimeoutMs = STARTUP_TIMEOUT_MS,
}) {
  const child = spawn(binary, args, { stdio: ["pipe", "pipe", "pipe"] });
  if (forwardStderr) {
    child.stderr.on("data", (bytes) => {
      if (typeof bytes === "string" || bytes instanceof Uint8Array) {
        process.stderr.write(bytes);
      }
    });
  }
  const lines = createInterface({ input: child.stdout });
  /** @type {Error | undefined} */
  let childError;
  const closed = new Promise((resolve) => {
    child.once("close", resolve);
  });
  /** @type {Promise<{value: {url: string}} | {error: Error}>} */
  const settled = new Promise((resolve) => {
    /** @type {Array<() => void>} */
    const removeListeners = [];
    /** @type {{timer?: NodeJS.Timeout}} */
    const state = {};
    let complete = false;
    /** @param {{value: {url: string}} | {error: Error}} outcome */
    function finish(outcome) {
      if (complete) {
        return;
      }
      complete = true;
      clearTimeout(state.timer);
      for (const remove of removeListeners) {
        remove();
      }
      resolve(outcome);
    }
    /** @param {Error} error */
    const onError = (error) => {
      childError = error;
      finish({ error });
    };
    const onExit = () => finish({ error: new Error("viewer exited before readiness") });
    /** @param {string} line */
    const onLine = (line) => {
      try {
        finish({ value: parseRenderReadiness(line) });
      } catch (error) {
        finish({ error: error instanceof Error ? error : new Error(String(error)) });
      }
    };
    child.on("error", onError);
    child.once("close", () => child.off("error", onError));
    child.once("exit", onExit);
    lines.once("line", onLine);
    removeListeners.push(
      () => child.off("exit", onExit),
      () => lines.off("line", onLine)
    );
    state.timer = setTimeout(() => finish({ error: new Error("Viewer readiness timed out") }), startupTimeoutMs);
  });
  return {
    child,
    get childError() {
      return childError;
    },
    async ready() {
      const outcome = await settled;
      if ("error" in outcome) {
        throw outcome.error;
      }
      return outcome.value;
    },
    async stop() {
      lines.close();
      if (typeof child.pid === "number" && child.exitCode === null && child.signalCode === null) {
        const exited = once(child, "exit");
        child.kill("SIGTERM");
        const escalation = setTimeout(() => child.kill("SIGKILL"), SHUTDOWN_GRACE_MS);
        /** @type {NodeJS.Timeout | undefined} */
        let deadline;
        const timedOut = new Promise((resolve) => {
          deadline = setTimeout(() => resolve(false), SHUTDOWN_LIMIT_MS);
        });
        try {
          /** @type {unknown} */
          const ended = await Promise.race([exited, timedOut]);
          if (ended === false) {
            throw new Error("Viewer did not exit after shutdown");
          }
        } finally {
          clearTimeout(escalation);
          clearTimeout(deadline);
        }
      } else if (typeof child.pid !== "number") {
        await closed;
      }
    },
  };
}
