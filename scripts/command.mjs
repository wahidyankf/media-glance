import { spawnSync } from "node:child_process";

/**
 * @param {string} command
 * @param {string[]} args
 * @param {import("node:child_process").SpawnSyncOptions} [options]
 * @param {(command: string, args: string[], options: import("node:child_process").SpawnSyncOptions) =>
 *   {status?: number | null, error?: Error, stdout?: string | Buffer | null}} [run]
 * @returns {{status?: number | null, error?: Error, stdout?: string | Buffer | null}}
 */
export function checked(command, args, options = {}, run = spawnSync) {
  const result = run(command, args, { stdio: "inherit", ...options });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`${command} exited ${result.status ?? "without a status"}`);
  }
  return result;
}
