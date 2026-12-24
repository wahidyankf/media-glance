import { fileURLToPath } from "node:url";
import { Console } from "node:console";
import { main } from "./tooling.mjs";

// Runs one command line and returns its exit status. The process entry below
// runs only when this file is the entry point, so a test can import the module
// and pass its own error output.
/**
 * @param {string[]} args
 * @param {string} root
 * @param {(message: unknown) => void} err
 * @returns {number}
 */
export function runCli(args, root, err) {
  /** @type {{code: number, error?: unknown}} */
  const outcome = main(args, root);
  const { error } = outcome;
  if (error) {
    err(error);
  }
  return outcome.code;
}

const runtimeArgumentCount = 2;

/**
 * @param {string[]} argv - Complete runtime argument list.
 * @param {import("node:stream").Writable} stdout - Command output stream.
 * @param {import("node:stream").Writable} stderr - Diagnostic output stream.
 * @returns {number} The command exit status.
 */
export function runCliEntry(argv, stdout, stderr) {
  const diagnostics = new Console({ ignoreErrors: true, stderr, stdout });
  return runCli(argv.slice(runtimeArgumentCount), fileURLToPath(new URL("..", import.meta.url)), (message) => {
    diagnostics.error(message);
  });
}

if (import.meta.main) {
  process.exitCode = runCliEntry(process.argv, process.stdout, process.stderr);
}
