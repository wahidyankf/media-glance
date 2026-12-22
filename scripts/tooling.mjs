import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import nodePath from "node:path";
import { checked } from "./command.mjs";
import { inventory } from "./coverage.mjs";
import { parseGateArgs, runSurface, runTarget } from "./gate-runner.mjs";
import { targets as gateTargets } from "./gates.mjs";
import { runScan } from "./hermetic-scan.mjs";
import { networkDenialPrefix } from "./network-denial.mjs";
import { goToolchain, installTools, vulncheck } from "./tools.mjs";
import { formatFinding, runWiring } from "./wiring.mjs";

export { checked } from "./command.mjs";
export { checkCoverage, inventory } from "./coverage.mjs";

export const version = "v0.6.0";
export const targets = ["darwin_arm64", "darwin_amd64", "linux_arm64", "linux_amd64"];

/**
 * @param {unknown} pkg
 * @returns {{katex: string, mermaid: string}} The exact vendor pins.
 */
function vendorPins(pkg) {
  if (typeof pkg !== "object" || pkg === null || !("devDependencies" in pkg)) {
    throw new Error("Invalid vendor dependency pins");
  }
  const dependencies = pkg.devDependencies;
  if (
    typeof dependencies !== "object" ||
    dependencies === null ||
    !("mermaid" in dependencies) ||
    !("katex" in dependencies) ||
    typeof dependencies.mermaid !== "string" ||
    typeof dependencies.katex !== "string"
  ) {
    throw new Error("Invalid vendor dependency pins");
  }
  return { katex: dependencies.katex, mermaid: dependencies.mermaid };
}

/**
 * @param {string} root
 * @param {{readFileSync: (path: string, encoding: "utf8") => string,
 *   writeFileSync: (path: string, data: string) => void,
 *   mkdirSync: (path: string, options: {recursive: boolean}) => unknown,
 *   rmSync: (path: string, options: {recursive: boolean, force: boolean}) => void,
 *   cpSync: (source: string, destination: string) => void,
 *   readdirSync: (path: string) => string[]}} [io]
 * @returns {void}
 */
export function vendor(root, io = { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync }) {
  /** @type {unknown} */
  const pkg = JSON.parse(io.readFileSync(nodePath.join(root, "package.json"), "utf8"));
  const versions = vendorPins(pkg);
  /** @type {Array<[string, string]>} */
  const pins = [
    ["mermaid", versions.mermaid],
    ["katex", versions.katex],
  ];
  for (const [name, pin] of pins) {
    /** @type {unknown} */
    const installed = JSON.parse(io.readFileSync(nodePath.join(root, "node_modules", name, "package.json"), "utf8"));
    if (typeof installed !== "object" || installed === null || !("version" in installed) || installed.version !== pin) {
      throw new Error(`${name} version does not match its exact pin`);
    }
  }
  const source = nodePath.join(root, "node_modules/mermaid/dist");
  const output = nodePath.join(root, "web/vendor");
  io.writeFileSync(nodePath.join(root, "node_modules/go.mod"), "module media-glance-vendor\ngo 1.26\n");
  const math = io.readFileSync(nodePath.join(root, "node_modules/katex/dist/katex.mjs"), "utf8");
  if (!math.includes(`var version = "${versions.katex}"`)) {
    throw new Error("Patched KaTeX version marker missing");
  }
  const chunk = "katex-C5OPUE3Q.mjs";
  if (!io.readdirSync(nodePath.join(source, "chunks/mermaid.esm.min")).includes(chunk)) {
    throw new Error("Expected Mermaid math chunk changed; inspect upstream graph before updating");
  }
  io.rmSync(output, { force: true, recursive: true });
  io.mkdirSync(output, { recursive: true });
  io.cpSync(nodePath.join(source, "mermaid.esm.min.mjs"), nodePath.join(output, "mermaid.esm.min.mjs"));
  io.writeFileSync(nodePath.join(output, "mermaid.esm.min.d.mts"), `export { default } from "mermaid";\n`);
  io.mkdirSync(nodePath.join(output, "chunks/mermaid.esm.min"), { recursive: true });
  for (const name of io.readdirSync(nodePath.join(source, "chunks/mermaid.esm.min"))) {
    if (name.endsWith(".mjs")) {
      io.cpSync(
        nodePath.join(source, "chunks/mermaid.esm.min", name),
        nodePath.join(output, "chunks/mermaid.esm.min", name)
      );
    }
  }
  io.writeFileSync(nodePath.join(output, "chunks/mermaid.esm.min", chunk), math);
  // Mermaid 11.16.1 ER rows discard explicit class/node fill on odd stripes.
  // Only an authored fill bypasses the normal theme’s alternating backgrounds.
  const erChunk = "chunk-NLANEA3F.mjs";
  const er = io.readFileSync(nodePath.join(source, "chunks/mermaid.esm.min", erChunk), "utf8");
  const expression = "fill:at?o:f,stroke:i";
  const expectedSplitParts = 2;
  if (er.split(expression).length !== expectedSplitParts) {
    throw new Error("ER renderer compatibility input changed; inspect upstream before updating");
  }
  io.writeFileSync(
    nodePath.join(output, "chunks/mermaid.esm.min", erChunk),
    er.replace(expression, "fill:/(^|;)fill:/.test(g)?O.fill:at?o:f,stroke:i")
  );
}
/**
 * @param {string} root
 * @param {Parameters<typeof checked>[3]} [run]
 * @param {NodeJS.Platform} [platform]
 * @param {string} [arch]
 * @param {NodeJS.ProcessEnv} [env]
 */
export function build(root, run = spawnSync, platform = process.platform, arch = process.arch, env = process.env) {
  checked(
    "go",
    ["build", "-trimpath", "-o", nodePath.join(root, "build/media-glance"), "."],
    {
      cwd: root,
      env: {
        ...env,
        CGO_ENABLED: "0",
        GOARCH: arch === "x64" ? "amd64" : arch,
        GOOS: platform,
        GOTOOLCHAIN: goToolchain,
      },
    },
    run
  );
}
/**
 * @param {string} root
 * @param {Parameters<typeof checked>[3]} [run]
 * @param {{readFileSync: (path: string) => Buffer, writeFileSync: (path: string, data: string) => void,
 *   mkdirSync: (path: string, options: {recursive: boolean}) => unknown}} [io]
 * @param {NodeJS.ProcessEnv} [env]
 */
export function release(root, run = spawnSync, io = { mkdirSync, readFileSync, writeFileSync }, env = process.env) {
  const destination = nodePath.join(root, "dist");
  io.mkdirSync(destination, { recursive: true });
  let manifest = "";
  for (const target of targets) {
    const [platform, arch] = target.split("_");
    const name = `media-glance_${version}_${target}`;
    checked(
      "go",
      ["build", "-trimpath", "-ldflags=-s -w", "-o", nodePath.join(destination, name), "."],
      {
        cwd: root,
        env: {
          ...env,
          CGO_ENABLED: "0",
          GOARCH: arch,
          GOOS: platform,
          GOTOOLCHAIN: goToolchain,
        },
      },
      run
    );
    const digest = createHash("sha256")
      .update(io.readFileSync(nodePath.join(destination, name)))
      .digest("hex");
    const line = `${digest}  ${name}\n`;
    manifest += line;
    io.writeFileSync(nodePath.join(destination, `${name}.sha256`), line);
  }
  io.writeFileSync(nodePath.join(destination, "checksums.txt"), manifest);
}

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
 * @returns {ReturnType<typeof checked> | ReturnType<typeof installTools> | ReturnType<typeof runWiring> |
 *   ReturnType<typeof runSurface> | number} The selected command result.
 */
export function dispatch(
  command,
  root,
  run = spawnSync,
  io = { mkdirSync, rmSync },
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
  const out = io.out ?? console.log;
  const gateDeps = () => ({
    root,
    run,
    io: fsIo,
    now,
    env: host.env,
    execPath: host.execPath,
    readStdin: io.readStdin ?? (() => readFileSync(0, "utf8")),
    /** @type {import("./gate-runner.mjs").GateDeps["inventory"]} */
    inventory: (base, directory, suffix) => inventory(base, directory, suffix, fsIo),
    /** @type {import("./gate-runner.mjs").GateDeps["git"]} */
    git: (argv) => {
      const { stdout } = exec("git", argv, { encoding: "utf8", stdio: "pipe" });
      if (typeof stdout !== "string") {
        throw new TypeError("git merge-base returned no text output");
      }
      return stdout.trim();
    },
    networkDenial: () =>
      networkDenialPrefix({
        env: host.env,
        log: out,
        platform: host.platform,
        run,
      }),
  });
  if (command === "tools") {
    return tools(root);
  }
  if (command === "setup") {
    return exec("git", ["config", "core.hooksPath", ".husky"]);
  }
  if (command === "vendor") {
    return vendor(root, fsIo);
  }
  if (command === "vulncheck") {
    return vulncheck(root, { env: host.env, run });
  }
  if (command === "build") {
    vendor(root, fsIo);
    if (!io.mkdirSync) {
      throw new TypeError("io.mkdirSync is not a function");
    }
    io.mkdirSync(nodePath.join(root, "build"), { recursive: true });
    return build(root, run, host.platform, host.arch, host.env);
  }
  if (command === "release") {
    vendor(root, fsIo);
    return release(root, run, fsIo, host.env);
  }
  if (command === "wiring") {
    const findings = io.wiring ? io.wiring() : runWiring(root);
    for (const item of findings) {
      out(formatFinding(item));
    }
    if (findings.length) {
      throw new Error(`wiring: ${findings.length} finding(s)`);
    }
    return findings;
  }
  if (command === "hermetic-scan") {
    const code = runScan(
      {
        listDir: (directory) => fsIo.readdirSync(nodePath.join(root, directory)),
        readText: (path) => fsIo.readFileSync(nodePath.join(root, path), "utf8"),
      },
      out
    );
    if (code !== 0) {
      throw new Error("hermetic-scan: findings above");
    }
    return code;
  }
  if (command === "gate") {
    return runSurface(parseGateArgs(args), gateDeps());
  }
  if (isGateTarget(command)) {
    return runTarget(command, gateDeps());
  }
  if (command === "browser-install") {
    return exec("pnpm", ["exec", "playwright", "install", "--with-deps", "chromium"], {
      env: {
        ...host.env,
        PLAYWRIGHT_BROWSERS_PATH: nodePath.join(root, ".deps/playwright"),
        PLAYWRIGHT_SKIP_BROWSER_GC: "1",
      },
    });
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
