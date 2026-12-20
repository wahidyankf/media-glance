import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { checked } from "./command.mjs";

const EXECUTABLE_MODE = 0o755;

// The golangci-lint version the lint gate runs. `pnpm run tools` builds exactly this version into .deps/bin from its
// Go module, so no other file states the number.
export const golangciLint = {
  module: "github.com/golangci/golangci-lint/v2/cmd/golangci-lint",
  version: "2.15.0",
};
// The Go toolchain every Go command of the gates, the builds, and the tool setup runs under.
export const goToolchain = "go1.26.12";
// The other Go analyzers the lint gate runs, built the same way. NilAway finds nil dereferences that the compiler
// allows; it publishes no releases, so its pin is a module pseudo-version. govulncheck finds calls into code with a
// known vulnerability.
export const goAnalyzers = {
  govulncheck: {
    module: "golang.org/x/vuln/cmd/govulncheck",
    version: "1.11.0",
  },
  nilaway: {
    module: "go.uber.org/nilaway/cmd/nilaway",
    version: "0.0.0-20261207123437-be94db5d41cc",
  },
};
/** @type {Record<string, {ls: string, lsSha: string, style: string, styleSha: string}>} */
export const manifests = {
  darwin_arm64: {
    ls: "darwin-arm64",
    lsSha: "0bc077f4447f076b4c92c14e9fd303f5b569eda2ec74b4dca2b55f75fae2e90c",
    style: "macos-aarch64",
    styleSha: "92ff0889e16324801bc072692974bb67f8161e62010fc90f96c62a17f81f32c7",
  },
  darwin_x64: {
    ls: "darwin-x64",
    lsSha: "eb373c159cbe556711d7cd316315de2dce969bfd54b31edb7eb9cab2937f2cca",
    style: "macos-x86_64",
    styleSha: "53c50a1605d0a6345d160a1a5a21db40bcf2bf9cd23c17f7c277a63a1bff3a7f",
  },
  linux_arm64: {
    ls: "linux-arm64",
    lsSha: "abd2572e8fc929dc838a81ffb8473c5bce0bf39bfe8edb4b120b3b623176ce83",
    style: "linux-aarch64",
    styleSha: "0ef2ebf0b7e5a652b65c4cb96c6d9ffb3981a98547de3c764465bbf54a8d761a",
  },
  linux_x64: {
    ls: "linux-x64",
    lsSha: "e9235d2d72ef55bc41cf8c99cda2ed64777682024b4bb81f5dea425060c5cbb8",
    style: "linux-x86_64",
    styleSha: "bcb0d855e91f102f28a370e850f8566b3b44b79e6274d806ea5246837c0fd5ab",
  },
};
/** @param {import("node:crypto").BinaryLike} bytes
 * @returns {string}
 */
export function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}
/** @param {string} platform
 * @param {string} arch
 * @returns {{name: string, url: string, sha: string, type: string, strip?: boolean, destination: string}[]}
 */
export function downloads(platform, arch) {
  const target = manifests[`${platform}_${arch}`];
  if (!target) {
    throw new Error(`Unsupported development host: ${platform}/${arch}`);
  }
  return [
    {
      destination: "luacov",
      name: "luacov",
      sha: "29e688efd84fba20a76f16525516f6cafdf41cc7b4bc95c631966a666f4ed3a0",
      strip: true,
      type: "tar",
      url: "https://codeload.github.com/lunarmodules/luacov/tar.gz/b1f9eae400da976b93edb7f94cf5d05f538a0655",
    },
    {
      destination: "lua-language-server",
      name: "luals",
      sha: target.lsSha,
      strip: false,
      type: "tar",
      url: `https://github.com/LuaLS/lua-language-server/releases/download/3.19.1/lua-language-server-3.19.1-${target.ls}.tar.gz`,
    },
    {
      destination: "bin",
      name: "stylua",
      sha: target.styleSha,
      type: "zip",
      url: `https://github.com/JohnnyMorganz/StyLua/releases/download/v2.5.2/stylua-${target.style}.zip`,
    },
  ];
}
/** @param {string} root
 * @param {{platform?: string, arch?: string, run?: NonNullable<Parameters<typeof checked>[3]>,
 *   io?: {mkdirSync: (path: string, options: {recursive: true}) => unknown,
 *     mkdtempSync: (prefix: string) => string, readFileSync: (path: string) => Buffer,
 *     rmSync: (path: string, options: {force: true, recursive: true}) => void,
 *     chmodSync: (path: string, mode: number) => void}, entries?: ReturnType<typeof downloads>,
 *   env?: NodeJS.ProcessEnv}} [options]
 * @returns {string}
 */
export function installTools(
  root,
  {
    platform = process.platform,
    arch = process.arch,
    run = spawnSync,
    io = { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync },
    entries = downloads(platform, arch),
    env = process.env,
  } = {}
) {
  const deps = path.join(root, ".deps");
  io.mkdirSync(deps, { recursive: true });
  const stage = io.mkdtempSync(path.join(deps, "download-"));
  /** @param {string} name
   * @param {string[]} args
   * @param {import("node:child_process").SpawnSyncOptions} [options]
   * @returns {ReturnType<typeof checked>}
   */
  const exec = (name, args, options = {}) => checked(name, args, options, run);
  try {
    for (const item of entries) {
      const archive = path.join(stage, item.name);
      exec("curl", ["-fsSL", item.url, "-o", archive]);
      if (sha256(io.readFileSync(archive)) !== item.sha) {
        throw new Error(`${item.name} download checksum mismatch`);
      }
      const destination = path.join(deps, item.destination);
      io.mkdirSync(destination, { recursive: true });
      if (item.type === "zip") {
        exec("unzip", ["-oq", archive, "-d", destination]);
      } else {
        exec("tar", ["-xzf", archive, "-C", destination, ...(item.strip ? ["--strip-components=1"] : [])]);
      }
    }
    io.chmodSync(path.join(deps, "bin/stylua"), EXECUTABLE_MODE);
    io.mkdirSync(path.join(deps, "bin"), { recursive: true });
    for (const tool of [golangciLint, goAnalyzers.nilaway, goAnalyzers.govulncheck]) {
      exec("go", ["install", `${tool.module}@v${tool.version}`], {
        env: { ...env, GOBIN: path.join(deps, "bin"), GOTOOLCHAIN: goToolchain },
      });
    }
  } finally {
    io.rmSync(stage, { force: true, recursive: true });
  }
  return deps;
}

// Runs the pinned govulncheck over the module. govulncheck asks `go list` for the Go version with GO111MODULE=off,
// which turns off toolchain selection, so it would read the version of whichever go comes first on PATH. The
// pinned toolchain's own go is put first instead.
/** @param {string} root
 * @param {{run?: NonNullable<Parameters<typeof checked>[3]>, env?: NodeJS.ProcessEnv}} [options]
 * @returns {ReturnType<typeof checked>}
 */
export function vulncheck(root, { run = spawnSync, env = process.env } = {}) {
  const toolEnv = { ...env, GOTOOLCHAIN: goToolchain };
  const output = checked(
    "go",
    ["env", "GOROOT"],
    { cwd: root, encoding: "utf8", env: toolEnv, stdio: "pipe" },
    run
  ).stdout;
  if (typeof output !== "string") {
    throw new TypeError("Go toolchain did not return a text GOROOT");
  }
  const goroot = output.trim();
  if (!path.isAbsolute(goroot)) {
    throw new TypeError("Go toolchain returned a non-absolute GOROOT");
  }
  return checked(
    path.join(root, ".deps/bin/govulncheck"),
    ["./..."],
    {
      cwd: root,
      env: {
        ...toolEnv,
        PATH: [path.join(goroot, "bin"), env.PATH ?? ""].join(path.delimiter),
      },
    },
    run
  );
}
