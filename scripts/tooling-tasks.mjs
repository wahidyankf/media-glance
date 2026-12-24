import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import nodePath from "node:path";
import { checked } from "./command.mjs";
import { runScan } from "./hermetic-scan.mjs";
import { goToolchain } from "./tools.mjs";
import { formatFinding, runWiring } from "./wiring.mjs";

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

const vendorIo = { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync };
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
export function vendor(root, io = vendorIo) {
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
const releaseIo = { mkdirSync, readFileSync, writeFileSync };
/**
 * @param {string} root
 * @param {Parameters<typeof checked>[3]} [run]
 * @param {{readFileSync: (path: string) => Buffer, writeFileSync: (path: string, data: string) => void,
 *   mkdirSync: (path: string, options: {recursive: boolean}) => unknown}} [io]
 * @param {NodeJS.ProcessEnv} [env]
 */
export function release(root, run = spawnSync, io = releaseIo, env = process.env) {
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
 * @param {string} root
 * @param {{wiring?: () => ReturnType<typeof runWiring>}} io
 * @param {(line: string) => void} out
 * @returns {ReturnType<typeof runWiring>} The findings, when there are none to fail on.
 */
export function runWiringCommand(root, io, out) {
  const findings = io.wiring ? io.wiring() : runWiring(root);
  for (const item of findings) {
    out(formatFinding(item));
  }
  if (findings.length > 0) {
    throw new Error(`wiring: ${findings.length} finding(s)`);
  }
  return findings;
}

/**
 * @param {string} root
 * @param {{readdirSync: (path: string) => string[], readFileSync: (path: string, encoding: "utf8") => string}} fsIo
 * @param {(line: string) => void} out
 * @returns {number} The scan's exit code, zero when it found nothing.
 */
export function runHermeticScanCommand(root, fsIo, out) {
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
