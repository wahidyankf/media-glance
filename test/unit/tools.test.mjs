import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { downloads, installTools, sha256 } from "../../scripts/tools.mjs";
import { memoryFs } from "./memory-fs.mjs";

const body = Buffer.from("synthetic archive");
const entries = [
  {
    name: "source",
    url: "https://example.invalid/source",
    sha: sha256(body),
    type: "tar",
    strip: true,
    destination: "luacov",
  },
  {
    name: "server",
    url: "https://example.invalid/server",
    sha: sha256(body),
    type: "tar",
    strip: false,
    destination: "lua-language-server",
  },
  {
    name: "style",
    url: "https://example.invalid/style",
    sha: sha256(body),
    type: "zip",
    destination: "bin",
  },
];
// Each case runs in a fresh in-memory tree at /repo, with the host given in full.
const host = { platform: "linux", arch: "x64" };
function fixture(fn) {
  const fs = memoryFs();
  fs.mkdirSync("/repo", { recursive: true });
  return fn("/repo", fs);
}
// The fake runner writes what curl and unzip would write, into the same tree,
// so the install reads back the bytes it fetched.
function runner(fs, calls) {
  return (command, args) => {
    calls.push({ command, args });
    if (command === "curl") fs.writeFileSync(args.at(-1), body);
    if (command === "unzip")
      fs.writeFileSync(join(args.at(-1), "stylua"), "synthetic binary");
    return { status: 0 };
  };
}
test("development tool manifests cover the four supported platforms with pinned SHA checksums", () => {
  for (const [platform, arch] of [
    ["linux", "x64"],
    ["linux", "arm64"],
    ["darwin", "x64"],
    ["darwin", "arm64"],
  ])
    for (const entry of downloads(platform, arch)) {
      assert.match(entry.sha, /^[a-f0-9]{64}$/);
      assert.match(entry.url, /^https:/);
    }
  assert.throws(() => downloads("win32", "x64"), /Unsupported/);
  assert.equal(
    sha256("a"),
    "ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb",
  );
});
test("explicit development setup verifies bytes before extracting and always cleans its staging directory", () =>
  fixture((root, fs) => {
    const calls = [];
    const location = installTools(root, {
      ...host,
      entries,
      io: fs,
      run: runner(fs, calls),
    });
    assert.equal(location, join(root, ".deps"));
    assert.ok(fs.existsSync(join(location, "bin/stylua")));
    assert.equal(fs.modeOf(join(location, "bin/stylua")), 0o755);
    assert.equal(calls.filter((c) => c.command === "curl").length, 3);
    assert.ok(calls.some((c) => c.args.includes("--strip-components=1")));
    assert.deepEqual(
      fs.list().filter((path) => path.includes("/download-")),
      [],
    );
  }));
test("setup fails closed for bad downloads, extraction, spawn and unsupported hosts", () =>
  fixture((root, fs) => {
    const calls = [];
    assert.throws(
      () =>
        installTools(root, {
          ...host,
          io: fs,
          entries: [{ ...entries[0], sha: "wrong" }],
          run: runner(fs, calls),
        }),
      /checksum/,
    );
    assert.equal(calls.length, 1);
    assert.throws(
      () =>
        installTools(root, {
          ...host,
          io: fs,
          entries,
          run: () => ({ error: new Error("spawn failure") }),
        }),
      /spawn failure/,
    );
    assert.throws(
      () =>
        installTools(root, {
          ...host,
          io: fs,
          entries,
          run: () => ({ status: null }),
        }),
      /without a status/,
    );
    const success = runner(fs, []);
    assert.throws(
      () =>
        installTools(root, {
          ...host,
          io: fs,
          entries,
          run: (command, args) =>
            command === "tar" ? { status: 2 } : success(command, args),
        }),
      /tar exited 2/,
    );
    assert.throws(
      () =>
        installTools(root, {
          platform: "win32",
          arch: "x64",
          io: fs,
          run: success,
        }),
      /Unsupported/,
    );
    fs.mkdirSync(join(root, ".deps/bin"), { recursive: true });
    fs.writeFileSync(join(root, ".deps/bin/stylua"), "existing");
    assert.equal(
      installTools(root, { ...host, entries: [], io: fs, run: success }),
      join(root, ".deps"),
    );
  }));
