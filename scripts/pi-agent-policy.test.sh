#!/usr/bin/env bash
# Verify the Pi policy extension: a model tool call runs only when the repository's policy endpoint allows it, and a
# call the endpoint cannot answer is refused. The fixture is a disposable checkout holding copies of the repository's own
# endpoint, extension, and ignore file; the checkout under test is never written. Pi itself is not needed. Adapted from
# the shared catalog (commit `3fc68b4`).
set -euo pipefail

while IFS= read -r name; do
	unset "$name"
done < <(git rev-parse --local-env-vars)
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null GIT_CONFIG_NOSYSTEM=1

repo=$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
work=$(mktemp -d "${TMPDIR:-/tmp}/pi-policy.XXXXXX")
work=$(CDPATH='' cd -- "$work" && pwd -P)
trap 'rm -rf -- "$work"' EXIT HUP INT TERM

# A version manager may resolve `node` only inside the checkout, so name the real binary before leaving it.
node_binary=$(cd "$repo" && node -p 'process.execPath')

extension="$repo/.pi/extensions/agent-policy.js"
[[ -f $extension ]] || {
	printf 'FAIL: the Pi policy extension is missing\n' >&2
	exit 1
}

fixture="$work/checkout"
git init -q "$fixture"
mkdir -p "$fixture/scripts" "$fixture/.pi/extensions" "$fixture/docs" "$fixture/src"
cp "$repo/scripts/agent-policy-hook.sh" "$repo/scripts/pi-guard.mjs" "$fixture/scripts/"
cp "$repo/.gitignore" "$work/real.gitignore"
cp "$extension" "$fixture/.pi/extensions/"
printf 'synthetic\n' >"$fixture/docs/note.md"
printf '{"type":"module"}\n' >"$fixture/.pi/package.json"

"$node_binary" --input-type=module - "$fixture" "$work" <<'JS'
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
const [root, work] = process.argv.slice(2);
const { default: register } = await import(pathToFileURL(join(root, ".pi/extensions/agent-policy.js")).href);
const handlers = new Map();
register({ on: (event, handler) => handlers.set(event, handler) });
const call = handlers.get("tool_call");
let failures = 0;
const fail = (message) => {
  console.error(`FAIL: ${message}`);
  failures += 1;
};
async function expect(want, toolName, input, label = JSON.stringify(input)) {
  const result = await call?.({ type: "tool_call", toolName, input }, { cwd: root });
  const got = result?.block ? "block" : "allow";
  if (got !== want || (got === "block" && !result.reason))
    fail(`${toolName} ${label}: got ${got}, want ${want} with a reason when blocked`);
}

await expect("allow", "read", { path: "docs/note.md" });
await expect("allow", "read", { path: ".env.example" });
await expect("allow", "bash", { command: "cat .env.example" });
await expect("block", "read", { path: ".env" });
await expect("block", "read", { path: ".env.example.bak" });
await expect("block", "read", { path: ".env.example-old" });
await expect("block", "read", { path: "@.env" });
await expect("block", "read", { path: "~/.env" });
await expect("block", "write", { path: ".env.production", content: "x" });
await expect("block", "edit", { path: "credentials/key", edits: [] });
await expect("block", "grep", { pattern: "x", path: ".env" });
await expect("block", "read", { path: join(root, "secrets/token") });
await expect("block", "read", { path: "apps/example/credentials/key" });
await expect("block", "ls", { path: "secrets" });
await expect("allow", "read", { path: "docs/secrets.md" });
// A file tool is judged by its path only, never by the text it writes or searches for.
await expect("allow", "write", { path: "docs/new.md", content: "keep .env out of secrets/" });
await expect("allow", "edit", { path: "docs/note.md", edits: [{ oldText: ".env", newText: "credentials/" }] });
await expect("allow", "grep", { pattern: ".env", path: "docs" });

await expect("block", "bash", { command: "cat .env" });
await expect("block", "powershell", { command: "cat .env" });
await expect("block", "bash", { command: "cat .e\"\"nv" });
await expect("block", "bash", { command: "cat .ENV" });
await expect("block", "bash", { command: "cd docs\nsecrets/run" });
await expect("block", "bash", { command: "grep -r x\tsecrets" });
await expect("block", "bash", { command: "ls Credentials" });
await expect("block", "bash", { command: 'cat .env # "tool_name":"other"' });
await expect("allow", "bash", { command: "git status" });
// This repository tracks no compute guard, so the extension judges paths only.
await expect("allow", "bash", { command: "npm ci" });

await expect("block", "custom_reader", { path: ".env" });
await expect("block", "custom_reader", { file_path: "secrets/token" });
await expect("block", "custom_reader", { query: "first\n.env" });
await expect("block", "custom_reader", { path: ".env", tool_name: "other" });
await expect("allow", "custom_reader", { path: "docs/note.md" });

// grep runs only without an including glob. A glob that starts with ! only excludes.
async function globs(want, list) {
  for (const glob of list) await expect(want, "grep", { pattern: "x", glob });
}
await expect("allow", "grep", { pattern: "x" });
await globs("allow", ["", "!secrets/**", "!.env*", "!* ", "!**/[]l]", "!{[}],*}", "!\\"]);
await globs("block", [
  ".env*", ".env", ".env.production", "**/.env.staging", ".*", "[.]env*", "?env", "*", "**/*", "*.md", "docs/**",
  "secrets/**", "**/credentials/**", " !x", "*.md\u{a0}", "#*",
]);
await globs("block", [null, 7, ["!x"]]);
const refused = await call?.({ type: "tool_call", toolName: "grep", input: { pattern: "x", glob: "*.md" } }, { cwd: root });
if (!/narrow the search with path/i.test(refused?.reason)) fail("the grep refusal does not say to narrow with path");

// Every spelling of a protected path is refused. The stand-ins exist, so that the links resolve.
mkdirSync(join(root, "secrets"));
for (const path of [".env", "secrets/token"]) writeFileSync(join(root, path), "synthetic\n");
symlinkSync(".env", join(root, "link-file"));
symlinkSync("secrets", join(root, "link-dir"));
symlinkSync(root, join(root, "docs/checkout"));
for (const path of [
  ".ENV", "SECRETS/token", "@.env", `@${join(root, ".env")}`, join(root, ".env"), "docs/../.env",
  pathToFileURL(join(root, ".env")).href, "link-file", "link-dir", "link-dir/token", "link-dir/new",
  "docs/checkout/.env",
]) {
  await expect("block", "grep", { pattern: "x", path });
  await expect("block", "read", { path });
}

// A call to a Pi built-in tool that carries an argument the tool does not declare is refused.
for (const name of ["cwd", "workdir", "file_path", "filePath", "files", "include"]) {
  await expect("block", "read", { path: "docs/note.md", [name]: "/dev/null" });
  await expect("block", "grep", { pattern: "x", [name]: "/dev/null" });
}
await expect("block", "ls", { path: "docs", paths: ["docs"] });
await expect("block", "find", { pattern: "x", file_paths: ["docs"] });
await expect("block", "bash", { command: "git status", cwd: "/" });
// Every argument Pi's tools do declare still passes.
await expect("allow", "read", { path: "docs/note.md", offset: 1, limit: 1 });
await expect("allow", "write", { path: "docs/new.md", content: "x" });
await expect("allow", "edit", { path: "docs/note.md", edits: [] });
await expect("allow", "grep", {
  pattern: "x", path: "docs", glob: "!x", ignoreCase: true, literal: true, context: 1, limit: 1,
});
await expect("allow", "find", { pattern: "*.md", path: "docs", limit: 1 });
await expect("allow", "ls", { path: "docs", limit: 1 });
await expect("allow", "bash", { command: "git status", timeout: 1 });
await expect("allow", "powershell", { command: "git status", timeout: 1 });

// The endpoint accepts the harnesses it knows and no other.
const endpoint = join(root, "scripts/agent-policy-hook.sh");
const unknown = spawnSync("bash", [endpoint, "--harness", "other"], { input: "{}", encoding: "utf8" });
if (unknown.status !== 2) fail(`an unknown harness: exit ${unknown.status}, want 2`);

// An endpoint that fails, answers anything, or is missing refuses every call.
for (const [label, body] of [["a failing endpoint", "exit 1\n"], ["an endpoint that answers", "echo no\n"]]) {
  renameSync(endpoint, `${endpoint}.real`);
  writeFileSync(endpoint, body);
  await expect("block", "read", { path: "docs/note.md" }, label);
  renameSync(`${endpoint}.real`, endpoint);
}
renameSync(endpoint, `${endpoint}.real`);
await expect("block", "read", { path: "docs/note.md" }, "a missing endpoint");
renameSync(`${endpoint}.real`, endpoint);

// A judgement that cannot be loaded refuses every call.
const broken = join(work, "broken");
mkdirSync(join(broken, ".pi/extensions"), { recursive: true });
copyFileSync(join(root, ".pi/extensions/agent-policy.js"), join(broken, ".pi/extensions/agent-policy.js"));
writeFileSync(join(broken, ".pi/package.json"), '{"type":"module"}\n');
const alone = await import(pathToFileURL(join(broken, ".pi/extensions/agent-policy.js")).href);
const lonely = new Map();
alone.default({ on: (event, handler) => lonely.set(event, handler) });
const answer = await lonely.get("tool_call")({ toolName: "read", input: { path: "note.md" } }, { cwd: broken });
if (!answer?.block) fail("a checkout without the judgement allows a call");

// Precondition of the extension: Git ignores every protected path, in any letter case.
// tree makes a repository with the real .gitignore and a synthetic file at each path.
function tree(name, paths) {
  const top = join(work, name);
  for (const path of [...paths, "docs/note.md"]) {
    mkdirSync(dirname(join(top, path)), { recursive: true });
    writeFileSync(join(top, path), "synthetic\n");
  }
  copyFileSync(join(work, "real.gitignore"), join(top, ".gitignore"));
  spawnSync("git", ["init", "-q", top]);
  return top;
}
function ignored(top, path) {
  const args = ["-c", "core.excludesFile=/dev/null", "-c", "core.ignoreCase=false", "check-ignore", "--no-index", "-q"];
  return spawnSync("git", [...args, "--", path], { cwd: top }).status;
}
const rules = tree("rules", []);
const hidden = [".env", ".envrc", "apps/web/.env.production", "secrets/token", "apps/web/secrets/deep/key"];
hidden.push("credentials/key", "apps/web/credentials/deep/key");
for (const path of [...hidden, ...hidden.map((path) => path.toUpperCase())])
  if (ignored(rules, path) !== 0) fail(`.gitignore does not ignore the protected path ${path}`);
for (const path of ["docs/note.md", "docs/secrets.md"])
  if (ignored(rules, path) !== 1) fail(`.gitignore ignores ${path}`);

// grep without a glob, or with a negated one, lists no protected stand-in.
function searchProbe() {
  const files = ["secrets/token", "apps/web/credentials/key", ".env", "apps/web/.env.production", "apps/api/Secrets/key"];
  const top = tree("search", files);
  for (const glob of ["", "!x", "!secrets/**", "!.env*", "!*", "!!*", "!* ", "!**/[]l]", "!{[}],*}", "!\\"]) {
    const args = ["--no-config", "--no-ignore-global", "--files", "--null", "--hidden", ...(glob ? ["--glob", glob] : [])];
    const listed = spawnSync("rg", args, { cwd: top, encoding: "utf8" }).stdout.split("\0");
    const found = files.filter((path) => listed.includes(path));
    if (found.length || (!glob && !listed.includes("docs/note.md")))
      fail(`a search with the glob ${JSON.stringify(glob)} listed ${JSON.stringify(found)}`);
  }
}
if (spawnSync("rg", ["--version"]).error) console.log("SKIP: rg is not installed; the search probe did not run");
else searchProbe();
if (failures) process.exit(1);
console.log("pi policy extension: all cases pass");
JS
