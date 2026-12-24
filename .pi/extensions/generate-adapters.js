// Generate this machine's agent adapters when a Pi session starts. The script reports its own failure as one warning
// and exits 0, and a session start never fails because of it.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../../scripts/generate-local-adapters.sh", import.meta.url));

/**
 * Runs a command and collects what it writes. A run that exits non-zero rejects with the stderr it left behind.
 * @param {string} command - Program to run.
 * @param {string[]} args - Its arguments.
 * @param {{timeout: number}} options - Time limit in milliseconds.
 * @returns {Promise<{stdout: string, stderr: string}>} What the run wrote.
 */
export function runProcess(command, args, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], timeout: options.timeout });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve({ stderr, stdout });
      } else {
        reject(
          Object.assign(new Error(`Command failed: ${[command, ...args].join(" ")}\n${stderr}`), { stderr, stdout })
        );
      }
    });
  });
}

/**
 * @param {unknown} error - The rejection of a run that exited non-zero.
 * @returns {string} The trimmed stderr that run left behind, or an empty string.
 */
function stderrOf(error) {
  return error instanceof Error && "stderr" in error && typeof error.stderr === "string" ? error.stderr.trim() : "";
}

/**
 * @param {StartRunner} run - Process runner.
 * @returns {Promise<string>} The generator's warning, or an empty string when it ran clean.
 */
async function generatorWarning(run) {
  try {
    const { stderr } = await run("bash", [script], { timeout: 120_000 });
    return stderr.trim();
  } catch (error) {
    return stderrOf(error);
  }
}

// Pi passes only its API; a unit test passes its own process runner.
/**
 * @typedef {{hasUI: boolean, ui: {notify: (message: string, level: "warning") => unknown}}} StartContext
 * @typedef {{on: (event: "session_start", handler: (event: unknown, context: StartContext) => Promise<void>) => unknown}} PiStartPort
 * @typedef {(command: string, args: string[], options: {timeout: number}) => Promise<{stdout: string, stderr: string}>} StartRunner
 */
/**
 * @param {PiStartPort} pi - Pi session event port.
 * @param {StartRunner} [run] - Process runner.
 * @returns {void} Registers the session callback.
 */
export default function generateAdapters(pi, run = runProcess) {
  pi.on("session_start", async (_event, ctx) => {
    const warning = await generatorWarning(run);
    if (warning && ctx.hasUI) {
      ctx.ui.notify(warning, "warning");
    }
  });
}
