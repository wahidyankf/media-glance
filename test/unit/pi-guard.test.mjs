import assert from "node:assert/strict";
import test from "node:test";
import { judge } from "#scripts/pi-guard.mjs";

const INVALID_NUMERIC_GLOB = 7;
const NON_BREAKING_SPACE_CODE_POINT = 160;

const refused = "Repository secret policy could not judge this call; tool refused.";

// A host double: the paths that exist, where links lead, and what the endpoint answers.
/**
 * @typedef {{command: string, args: string[], options: {input: string, encoding: string, timeout: number}}} EndpointCall
 */
/**
 * @param {{exists?: string[], links?: Record<string, string>, answer?: {status: number | null, stdout: string, error?: Error}}} [config]
 * @returns {{calls: EndpointCall[], homedir: () => string, existsSync: (path: string) => boolean,
 *   realpathSync: (path: string) => string, spawnSync: (command: string, args: string[], options: EndpointCall["options"]) => {status: number | null, stdout: string, error?: Error}}} The host double.
 */
function host({ exists = ["/repo"], links = {}, answer = { status: 0, stdout: "" } } = {}) {
  /** @type {EndpointCall[]} */
  const calls = [];
  return {
    calls,
    existsSync: (path) => exists.includes(path),
    homedir: () => "/home/u",
    realpathSync: (path) => links[path] ?? path,
    spawnSync: (command, args, options) => {
      calls.push({ args, command, options });
      return answer;
    },
  };
}
/**
 * @param {ReturnType<typeof host>} io
 * @returns {{tool_input: Record<string, unknown>, tool_name: string}} The decoded endpoint request.
 */
const sent = (io) => {
  const last = io.calls.at(-1);
  assert.ok(last, "Expected an endpoint request");
  /** @type {unknown} */
  const record = JSON.parse(last.options.input);
  assert.ok(typeof record === "object" && record !== null);
  /** @type {unknown} */
  const input = Reflect.get(record, "tool_input");
  /** @type {unknown} */
  const name = Reflect.get(record, "tool_name");
  assert.ok(typeof input === "object" && input !== null && !Array.isArray(input));
  assert.ok(typeof name === "string");
  /** @type {Record<string, unknown>} */
  const toolInput = Object.fromEntries(Object.entries(input));
  return { ...record, tool_input: toolInput, tool_name: name };
};
/**
 * @param {string} tool
 * @param {Record<string, unknown>} input
 * @param {ReturnType<typeof host>} io
 * @returns {string} The guard decision.
 */
const ask = (tool, input, io) => judge("/repo/", "/repo", tool, input, io);

void test("a silent endpoint allows the call, and it is asked as the Pi harness", () => {
  const io = host();
  assert.equal(ask("read", { path: "docs/a.md" }, io), "");
  assert.ok(io.calls[0]);
  assert.equal(io.calls[0].command, "/bin/bash");
  assert.deepEqual(io.calls[0].args, ["/repo/scripts/agent-policy-hook.sh", "--harness", "pi"]);
  assert.deepEqual(sent(io), {
    hook_event_name: "PreToolUse",
    tool_input: { path: "docs/a.md", resolved_path: "docs/a.md" },
    tool_name: "read_file",
  });
  assert.ok(io.calls[0].options.input.endsWith('"tool_name":"read_file"}'));
});

void test("a file tool is judged by the file its path opens, never by its text", () => {
  const io = host({
    exists: ["/repo", "/repo/link"],
    links: { "/repo/link": "/repo/.env" },
  });
  ask("write", { content: "secrets/", path: "@link" }, io);
  assert.deepEqual(sent(io).tool_input, {
    path: "link",
    resolved_path: ".env",
  });
  assert.equal(sent(io).tool_name, "write_file");
});

void test("a path is rewritten as Pi rewrites it before it opens the file", () => {
  const cases = [
    ["~", "../home/u"],
    ["~/a", "../home/u/a"],
    ["file:///repo/a%20b", "a b"],
    [`a${String.fromCodePoint(NON_BREAKING_SPACE_CODE_POINT)}b`, "a b"],
  ];
  for (const [path, judged] of cases) {
    const io = host();
    ask("edit", { edits: [], path }, io);
    assert.equal(sent(io).tool_input.path, judged, path);
    assert.equal(sent(io).tool_name, "edit_file");
  }
});

void test("the part of a path that does not exist yet follows its parent's link", () => {
  const io = host({
    exists: ["/repo", "/repo/dir"],
    links: { "/repo/dir": "/repo/secrets" },
  });
  ask("write", { content: "", path: "dir/new/file" }, io);
  assert.equal(sent(io).tool_input.resolved_path, "secrets/new/file");
  const none = host({ exists: [] });
  ask("read", { path: "a" }, none);
  assert.equal(sent(none).tool_input.resolved_path, "a");
});

void test("a search without a path is judged with no path", () => {
  const io = host();
  ask("grep", { pattern: ".env" }, io);
  assert.deepEqual(sent(io).tool_input, {});
});

void test("a shell command is judged without quotes and with flat whitespace", () => {
  for (const tool of ["bash", "powershell"]) {
    const io = host();
    ask(tool, { command: `cd a\ncat ".e'nv"` }, io);
    assert.deepEqual(sent(io).tool_input, { command: "cd a cat .env" });
    assert.equal(sent(io).tool_name, "bash");
  }
});

void test("any other tool is judged as a read of its whole input", () => {
  const io = host();
  ask("custom", { query: "a\tb", tool_name: "x" }, io);
  assert.deepEqual(sent(io).tool_input, { query: "a b", tool_name: "x" });
  assert.equal(sent(io).tool_name, "read_file");
});

void test("an argument that a built-in tool does not declare is refused unasked", () => {
  const io = host();
  const reason = ask("read", { cwd: "/", path: "a" }, io);
  assert.match(reason, /Pi's read tool does not declare: cwd/u);
  assert.equal(io.calls.length, 0);
});

void test("grep runs only without an including glob", () => {
  for (const glob of ["", "!secrets/**"]) {
    const io = host();
    assert.equal(ask("grep", { glob, pattern: "x" }, io), "", glob);
  }
  for (const glob of ["*", " !x", null, INVALID_NUMERIC_GLOB]) {
    const io = host();
    const reason = ask("grep", { glob, pattern: "x" }, io);
    assert.match(reason, /without an including glob/u, String(glob));
    assert.equal(io.calls.length, 0);
  }
});

void test("an endpoint's answer refuses the call with its reason", () => {
  const io = host({ answer: { status: 0, stdout: "denied here\n" } });
  assert.equal(ask("read", { path: "a" }, io), "denied here");
});

void test("a call the endpoint cannot judge is refused", () => {
  const answers = [
    { status: 2, stdout: "" },
    { status: null, stdout: "" },
    { error: new Error("timed out"), status: 0, stdout: "" },
  ];
  for (const answer of answers) {
    assert.equal(ask("read", { path: "a" }, host({ answer })), refused);
  }
  assert.equal(ask("bash", {}, host()), refused);
  assert.equal(ask("read", { path: "file://other/x" }, host()), refused);
});
