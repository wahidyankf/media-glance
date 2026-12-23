import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import nodePath from "node:path";
import { checked } from "./command.mjs";
import { inventory } from "./coverage.mjs";
import { parseGateArgs, runSurface, runTarget } from "./gate-runner.mjs";
import { targets as gateTargets } from "./gates.mjs";
import { networkDenialPrefix } from "./network-denial.mjs";
import { installTools, vulncheck } from "./tools.mjs";
import { build, release, runHermeticScanCommand, runWiringCommand, vendor } from "./tooling-tasks.mjs";

export { checked } from "./command.mjs";
export { checkCoverage, inventory } from "./coverage.mjs";
export { build, release, targets, version, vendor } from "./tooling-tasks.mjs";

const dispatchIo = { mkdirSync, rmSync };

/** @param {string} line - One line of command output. */
const writeLine = (line) => {
  process.stdout.write(`${line}\n`);
};

/**
 * @param {string} command
 * @returns {command is keyof typeof gateTargets} Whether the command is a registered target.
 */
function isGateTarget(command) {
  return Object.hasOwn(gateTargets, command);
}

/**
 * @typedef {{mkdirSync?: (path: string, options: {recursive: boolean}) => unknown,
 *   rmSync?: (path: string, options: {recursive: boolean, force: boolean}) => void,
 *   readFileSync?: {(path: string, encoding: "utf8"): string, (path: string): Buffer},
 *   readdirSync?: {(path: string): string[], (path: string, options: {withFileTypes: true}): Array<{name: string, isDirectory: () => boolean}>},
 *   statSync?: (path: string) => {mtimeMs: number},
 *   writeFileSync?: (path: string, data: string) => void,
 *   cpSync?: (source: string, destination: string) => void,
 *   host?: {platform: NodeJS.Platform, arch: string, env: NodeJS.ProcessEnv, execPath: string},
 *   out?: (line: string) => void, readStdin?: () => string,
 *   wiring?: () => ReturnType<typeof runWiring>}} DispatchIo
 */

/**
 * @param {string} command
 * @param {string} root
 * @param {NonNullable<Parameters<typeof checked>[3]>} [run]
 * @param {DispatchIo} [io]
 * @param {() => number} [now]
 * @param {typeof installTools} [tools]
 * @param {string[]} [args]
 * @returns {unknown} The selected command result.
 */
export function dispatch(
  command,
  root,
  run = spawnSync,
  io = dispatchIo,
  now = Date.now,
  tools = installTools,
  args = []
) {
  const host = io.host ?? {
    arch: process.arch,
    env: process.env,
    execPath: process.execPath,
    platform: process.platform,
  };
  const fsDefaults = { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync };
  const fsIo = {
    ...fsDefaults,
    ...io,
  };
  /**
   * @param {string} cmd
   * @param {string[]} argv
   * @param {import("node:child_process").SpawnSyncOptions} [opts]
   * @returns {ReturnType<typeof checked>} The process result.
   */
  const exec = (cmd, argv, opts = {}) => checked(cmd, argv, { cwd: root, ...opts }, run);
  const out = io.out ?? writeLine;
  const gateDeps = () => ({
    env: host.env,
    execPath: host.execPath,
    /** @type {import("./gate-runner.mjs").GateDeps["git"]} */
    git: (argv) => {
      const { stdout } = exec("git", argv, { encoding: "utf8", stdio: "pipe" });
      if (typeof stdout !== "string") {
        throw new TypeError("git merge-base returned no text output");
      }
      return stdout.trim();
    },
    /** @type {import("./gate-runner.mjs").GateDeps["inventory"]} */
    inventory: (base, directory, suffix) => inventory(base, directory, suffix, fsIo),
    io: fsIo,
    networkDenial: () =>
      networkDenialPrefix({
        env: host.env,
        log: out,
        platform: host.platform,
        run,
      }),
    now,
    readStdin: io.readStdin ?? (() => readFileSync(0, "utf8")),
    root,
    run,
  });
  /** @type {Record<string, (() => unknown) | undefined>} */
  const handlers = {
    "browser-install": () =>
      exec("pnpm", ["exec", "playwright", "install", "--with-deps", "chromium"], {
        env: {
          ...host.env,
          PLAYWRIGHT_BROWSERS_PATH: nodePath.join(root, ".deps/playwright"),
          PLAYWRIGHT_SKIP_BROWSER_GC: "1",
        },
      }),
    build: () => {
      vendor(root, fsIo);
      if (!io.mkdirSync) {
        throw new TypeError("io.mkdirSync is not a function");
      }
      io.mkdirSync(nodePath.join(root, "build"), { recursive: true });
      return build(root, run, host.platform, host.arch, host.env);
    },
    gate: () => runSurface(parseGateArgs(args), gateDeps()),
    "hermetic-scan": () => runHermeticScanCommand(root, fsIo, out),
    release: () => {
      vendor(root, fsIo);
      return release(root, run, fsIo, host.env);
    },
    setup: () => exec("git", ["config", "core.hooksPath", ".husky"]),
    tools: () => tools(root),
    vendor: () => vendor(root, fsIo),
    vulncheck: () => vulncheck(root, { env: host.env, run }),
    wiring: () => runWiringCommand(root, io, out),
  };
  const handler = Object.hasOwn(handlers, command) ? handlers[command] : undefined;
  if (handler) {
    return handler();
  }
  if (isGateTarget(command)) {
    return runTarget(command, gateDeps());
  }
  throw new Error(`Unknown command: ${command}`);
}

/**
 * @param {string[]} args
 * @param {string} root
 * @param {{run?: NonNullable<Parameters<typeof checked>[3]>, io?: DispatchIo, now?: () => number}} [options]
 * @returns {{code: number, result?: ReturnType<typeof dispatch>, error?: unknown}} The command outcome.
 */
export function main(args, root, options = {}) {
  try {
    const [command, ...rest] = args;
    if (!command || (rest.length > 0 && command !== "gate")) {
      throw new Error(
        "Usage: node scripts/cli.mjs <setup|tools|vendor|vulncheck|build|release|browser-install|wiring|test-quick|test-integration|test-e2e|test-behaviour-coverage|gate <surface>>"
      );
    }
    return {
      code: 0,
      result: dispatch(command, nodePath.resolve(root), options.run, options.io, options.now, undefined, rest),
    };
  } catch (error) {
    let message = "Unexpected error";
    try {
      if (error !== null && (typeof error === "object" || typeof error === "function") && "message" in error) {
        const { message: candidate } = error;
        message = typeof candidate === "string" ? candidate : message;
      }
    } catch {
      // A thrown value may expose a message property that cannot be read.
    }
    return { code: 1, error: message };
  }
}
