import assert from "node:assert/strict";
import nodePath from "node:path";
import test from "node:test";
import { downloads, goAnalyzers, golangciLint, goToolchain, installTools, sha256, vulncheck } from "#scripts/tools.mjs";
import { golangciPinFindings } from "#scripts/wiring.mjs";
import { memoryFs } from "./memory-fs.mjs";

const EXECUTABLE_FILE_MODE = 0o755;
const EXPECTED_TOOL_DOWNLOADS = 3;
const FAILED_ANALYZER_STATUS = 3;

const body = Buffer.from("synthetic archive");
/** @type {[ReturnType<typeof downloads>[number], ReturnType<typeof downloads>[number], ReturnType<typeof downloads>[number]]} */
const entries = [
  {
    destination: "luacov",
    name: "source",
    sha: sha256(body),
    strip: true,
    type: "tar",
    url: "https://example.invalid/source",
  },
  {
    destination: "lua-language-server",
    name: "server",
    sha: sha256(body),
    strip: false,
    type: "tar",
    url: "https://example.invalid/server",
  },
  {
    destination: "bin",
    name: "style",
    sha: sha256(body),
    type: "zip",
    url: "https://example.invalid/style",
  },
];
// Each case runs in a fresh in-memory tree at /repo, with the host given in full.
const host = { arch: "x64", platform: "linux" };
/**
 * @template T - Callback result.
 * @param {(root: string, fs: ReturnType<typeof memoryFs>) => T} fn
 * @returns {T} The callback result.
 */
function fixture(fn) {
  const fs = memoryFs();
  fs.mkdirSync("/repo", { recursive: true });
  return fn("/repo", fs);
}
// The fake runner writes what curl and unzip would write, into the same tree,
// so the install reads back the bytes it fetched.
/** @typedef {{command: string, args: string[], options: import("node:child_process").SpawnSyncOptions}} ToolCall */
/**
 * @param {ReturnType<typeof memoryFs>} fs
 * @param {ToolCall[]} calls
 * @returns {NonNullable<NonNullable<Parameters<typeof installTools>[1]>["run"]>} The fixture runner.
 */
function runner(fs, calls) {
  return (command, args, options) => {
    calls.push({ args, command, options });
    if (command === "curl" || command === "unzip") {
      const output = args.at(-1);
      assert.ok(output, "Expected archive output path");
      if (command === "curl") {
        fs.writeFileSync(output, body);
      } else {
        fs.writeFileSync(nodePath.join(output, "stylua"), "synthetic binary");
      }
    }
    return { status: 0 };
  };
}
void test("development tool manifests cover the four supported platforms with pinned SHA checksums", () => {
  /** @type {[string, string][]} */
  const hosts = [
    ["linux", "x64"],
    ["linux", "arm64"],
    ["darwin", "x64"],
    ["darwin", "arm64"],
  ];
  for (const [platform, arch] of hosts) {
    for (const entry of downloads(platform, arch)) {
      assert.match(entry.sha, /^[a-f0-9]{64}$/u);
      assert.match(entry.url, /^https:/u);
    }
  }
  assert.throws(() => downloads("win32", "x64"), /Unsupported/u);
  assert.equal(sha256("a"), "ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb");
});
void test("explicit development setup verifies bytes before extracting and always cleans its staging directory", () =>
  fixture((root, fs) => {
    /** @type {ToolCall[]} */
    const calls = [];
    const location = installTools(root, {
      ...host,
      entries,
      io: fs,
      run: runner(fs, calls),
    });
    assert.equal(location, nodePath.join(root, ".deps"));
    assert.ok(fs.existsSync(nodePath.join(location, "bin/stylua")));
    assert.equal(fs.modeOf(nodePath.join(location, "bin/stylua")), EXECUTABLE_FILE_MODE);
    assert.equal(calls.filter((c) => c.command === "curl").length, EXPECTED_TOOL_DOWNLOADS);
    assert.ok(calls.some((c) => c.args.includes("--strip-components=1")));
    assert.deepEqual(
      fs.list().filter((path) => path.includes("/download-")),
      []
    );
  }));
void test("setup fails closed for bad downloads, extraction, spawn and unsupported hosts", () =>
  fixture((root, fs) => {
    /** @type {ToolCall[]} */
    const calls = [];
    assert.throws(
      () =>
        installTools(root, {
          ...host,
          entries: [{ ...entries[0], sha: "wrong" }],
          io: fs,
          run: runner(fs, calls),
        }),
      /checksum/u
    );
    assert.equal(calls.length, 1);
    assert.throws(
      () =>
        installTools(root, {
          ...host,
          entries,
          io: fs,
          run: () => ({ error: new Error("spawn failure") }),
        }),
      /spawn failure/u
    );
    assert.throws(
      () =>
        installTools(root, {
          ...host,
          entries,
          io: fs,
          run: () => ({ status: null }),
        }),
      /without a status/u
    );
    const success = runner(fs, []);
    assert.throws(
      () =>
        installTools(root, {
          ...host,
          entries,
          io: fs,
          run: (command, args, options) => (command === "tar" ? { status: 2 } : success(command, args, options)),
        }),
      /tar exited 2/u
    );
    assert.throws(
      () =>
        installTools(root, {
          arch: "x64",
          io: fs,
          platform: "win32",
          run: success,
        }),
      /Unsupported/u
    );
    fs.mkdirSync(nodePath.join(root, ".deps/bin"), { recursive: true });
    fs.writeFileSync(nodePath.join(root, ".deps/bin/stylua"), "existing");
    assert.equal(installTools(root, { ...host, entries: [], io: fs, run: success }), nodePath.join(root, ".deps"));
  }));
void test("a golangci-lint pin stated outside scripts/tools.mjs is a finding, and the owner is exempt", () => {
  const files = {
    "scripts/tools.mjs": `version: "${golangciLint.version}"`,
    "docs/planted.md": `Install golangci-lint ${golangciLint.version}.`,
    "docs/clean.md": "No version is stated here.",
  };
  assert.deepEqual(
    golangciPinFindings(files).map((finding) => `${finding.path}:${finding.line} ${finding.rule}`),
    ["docs/planted.md:1 W-golangci-pin"]
  );
});

void test("setup builds the pinned golangci-lint into .deps/bin with the pinned Go toolchain", () =>
  fixture((root, fs) => {
    /** @type {ToolCall[]} */
    const calls = [];
    fs.mkdirSync(nodePath.join(root, ".deps/bin"), { recursive: true });
    fs.writeFileSync(nodePath.join(root, ".deps/bin/stylua"), "existing");
    installTools(root, {
      ...host,
      entries: [],
      env: { PATH: "/usr/bin" },
      io: fs,
      run: runner(fs, calls),
    });
    const build = calls.find((call) => call.command === "go");
    assert.ok(build);
    assert.ok(build.options.env);
    assert.deepEqual(build.args, ["install", `${golangciLint.module}@v${golangciLint.version}`]);
    assert.equal(build.options.env.GOBIN, nodePath.join(root, ".deps/bin"));
    assert.equal(build.options.env.GOTOOLCHAIN, "go1.26.12");
    assert.equal(build.options.env.PATH, "/usr/bin");
  }));

void test("setup builds the pinned NilAway and govulncheck into .deps/bin with the pinned Go toolchain", () =>
  fixture((root, fs) => {
    /** @type {ToolCall[]} */
    const calls = [];
    fs.mkdirSync(nodePath.join(root, ".deps/bin"), { recursive: true });
    fs.writeFileSync(nodePath.join(root, ".deps/bin/stylua"), "existing");
    installTools(root, {
      ...host,
      entries: [],
      env: { PATH: "/usr/bin" },
      io: fs,
      run: runner(fs, calls),
    });
    const builds = calls.filter((call) => call.command === "go");
    for (const tool of [goAnalyzers.nilaway, goAnalyzers.govulncheck]) {
      const build = builds.find((call) => call.args[1] === `${tool.module}@v${tool.version}`);
      assert.ok(build, `${tool.module} is built`);
      assert.equal(build.args[0], "install");
      assert.ok(build.options.env);
      assert.equal(build.options.env.GOBIN, nodePath.join(root, ".deps/bin"));
      assert.equal(build.options.env.GOTOOLCHAIN, "go1.26.12");
    }
  }));

void test("vulncheck runs the pinned govulncheck with the pinned toolchain's go first on PATH", () => {
  /** @type {ToolCall[]} */
  const calls = [];
  /** @type {NonNullable<NonNullable<Parameters<typeof installTools>[1]>["run"]>} */
  const run = (command, args, options) => {
    calls.push({ args, command, options });
    return { status: 0, stdout: "/toolchains/go1.26.12\n" };
  };
  vulncheck("/repo", { env: { PATH: "/usr/bin" }, run });
  assert.equal(goToolchain, "go1.26.12");
  assert.deepEqual(
    calls.map((call) => [call.command, ...call.args].join(" ")),
    ["go env GOROOT", "/repo/.deps/bin/govulncheck ./..."]
  );
  const [go, check] = calls;
  assert.ok(go?.options.env);
  assert.ok(check?.options.env);
  assert.equal(go.options.env.GOTOOLCHAIN, "go1.26.12");
  assert.equal(check.options.cwd, "/repo");
  assert.equal(check.options.env.GOTOOLCHAIN, "go1.26.12");
  assert.equal(check.options.env.PATH, "/toolchains/go1.26.12/bin:/usr/bin");
});

void test("vulncheck fails when the toolchain cannot be found or govulncheck reports a finding", () => {
  for (const failing of ["go", "/repo/.deps/bin/govulncheck"]) {
    /** @type {NonNullable<NonNullable<Parameters<typeof installTools>[1]>["run"]>} */
    const run = (command) => ({
      status: command === failing ? FAILED_ANALYZER_STATUS : 0,
      stdout: "/toolchains/go1.26.12\n",
    });
    assert.throws(() => vulncheck("/repo", { env: {}, run }), new RegExp(`${failing} exited 3`, "u"));
  }
});
