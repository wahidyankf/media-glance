// Generate this machine's agent adapters when a Pi session starts. The script reports its own failure as one warning
// and exits 0, and a session start never fails because of it.
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../../scripts/generate-local-adapters.sh", import.meta.url));

// Pi passes only its API; a unit test passes its own process runner.
/**
 * @typedef {{hasUI: boolean, ui: {notify: (message: string, level: "warning") => unknown}}} StartContext
 * @typedef {{on: (event: "session_start", handler: (event: unknown, context: StartContext) => Promise<void>) => unknown}} PiStartPort
 * @typedef {(command: string, args: string[], options: {timeout: number}, callback: (error: Error | null, stdout: string, stderr: string) => void) => unknown} StartRunner
 */
/**
 * @param {PiStartPort} pi - Pi session event port.
 * @param {StartRunner} [run] - Process runner.
 * @returns {void} Registers the session callback.
 */
export default function (pi, run = execFile) {
  pi.on("session_start", async (_event, ctx) => {
    const warning = await new Promise(
      /** @param {(value: string) => void} resolve - Completes with the warning. */
      (resolve) => {
        run("bash", [script], { timeout: 120000 }, (_error, _out, stderr) => resolve(stderr.trim()));
      }
    );
    if (warning && ctx.hasUI) {
      ctx.ui.notify(warning, "warning");
    }
  });
}
