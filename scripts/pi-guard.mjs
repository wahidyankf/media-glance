// The judgement behind Pi's guard, .pi/extensions/agent-policy.js: what of a model tool call the repository's policy
// endpoint, scripts/agent-policy-hook.sh, is asked about, and when a call is refused. It lives here so that the unit
// tests and the coverage floor reach it. Adapted from the shared catalog (commit `3fc68b4`).
import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import nodePath from "node:path";
import { fileURLToPath } from "node:url";

const hostIo = { existsSync, homedir, realpathSync, spawnSync };

/**
 * @typedef {{existsSync: (path: string) => boolean, homedir: () => string, realpathSync: (path: string) => string,
 *   spawnSync: (command: string, args: string[], options: {input: string, encoding: "utf8", timeout: number}) =>
 *     {status: number | null, stdout: string, error?: Error}}} GuardIo
 */

// The spaces that Pi's tools read as a plain space.
const spaces = /[\u{A0}\u{2000}-\u{200A}\u{202F}\u{205F}\u{3000}]/gu;

// Opened rewrites a path as Pi's tools do before they open it, so the endpoint judges the same file.
/**
 * @param {string} path - Path from the tool input.
 * @param {GuardIo} io - Host operations.
 * @returns {string} The path the tool opens.
 */
function opened(path, io) {
  const plain = path.replaceAll(spaces, " ").replace(/^@/u, "");
  if (plain === "~" || plain.startsWith("~/")) {
    return nodePath.join(io.homedir(), plain.slice("~/".length));
  }
  return plain.startsWith("file://") ? fileURLToPath(plain) : plain;
}

// Physical resolves the links in the part of a path that exists.
/**
 * @param {string} path - Absolute path to resolve.
 * @param {GuardIo} io - Host operations.
 * @returns {string} The physical path.
 */
function physical(path, io) {
  const rest = [];
  let parent = path;
  while (!io.existsSync(parent)) {
    const next = nodePath.dirname(parent);
    if (next === parent) {
      return path;
    }
    rest.unshift(nodePath.basename(parent));
    parent = next;
  }
  return nodePath.join(io.realpathSync(parent), ...rest);
}

// The arguments that Pi's own tools declare. A call to one of them that carries any other argument is refused, so the
// policy judges the same call that Pi runs.
const declared = new Map([
  ["read", ["path", "offset", "limit"]],
  ["write", ["path", "content"]],
  ["edit", ["path", "edits"]],
  ["bash", ["command", "timeout"]],
  ["powershell", ["command", "timeout"]],
  ["grep", ["pattern", "path", "glob", "ignoreCase", "literal", "context", "limit"]],
  ["find", ["pattern", "path", "limit"]],
  ["ls", ["path", "limit"]],
]);
const shells = new Set(["bash", "powershell"]);
// The endpoint's names for Pi's tools. Every other tool is judged as a read.
const endpointNames = new Map([
  ["write", "write_file"],
  ["edit", "edit_file"],
  ["bash", "bash"],
  ["powershell", "bash"],
]);

// Refusal is why a call is refused before the endpoint is asked, or "". grep runs only without an including glob; a
// glob that starts with ! only excludes.
/**
 * @param {string} tool - Tool name.
 * @param {Record<string, unknown>} input - Tool input.
 * @returns {string} The refusal reason, or an empty string.
 */
function refusal(tool, input) {
  const known = declared.get(tool);
  const extra = known ? Object.keys(input).filter((name) => !known.includes(name)) : [];
  if (extra.length > 0) {
    return (
      `Repository policy refuses arguments that Pi's ${tool} tool does not declare: ${extra.join(", ")}. ` +
      "Remove them."
    );
  }
  const { glob } = input;
  const excludes = glob === undefined || (typeof glob === "string" && (glob === "" || glob.startsWith("!")));
  return tool === "grep" && !excludes
    ? "Repository secret policy runs grep only without an including glob. " +
        "Narrow the search with path instead; a glob that starts with ! may exclude."
    : "";
}

// Subject is what the endpoint judges: a shell command without its quotes, the path of a built-in file tool and the file
// that path really opens, or the whole input of any other tool. The text a file tool writes or searches for is left out.
/**
 * @param {string} root - Repository root.
 * @param {string} cwd - Tool working directory.
 * @param {string} tool - Tool name.
 * @param {Record<string, unknown>} input - Tool input.
 * @param {GuardIo} io - Host operations.
 * @returns {Record<string, unknown>} The endpoint subject.
 */
function subject(root, cwd, tool, input, io) {
  if (shells.has(tool)) {
    const { command } = input;
    if (typeof command !== "string") {
      throw new TypeError("Expected a string command");
    }
    return { command: command.replaceAll(/["']/gu, "") };
  }
  if (!declared.has(tool)) {
    return input;
  }
  if (typeof input.path !== "string") {
    return {};
  }
  const path = nodePath.resolve(cwd, opened(input.path, io));
  return {
    path: nodePath.relative(root, path),
    resolved_path: nodePath.relative(io.realpathSync(root), physical(path, io)),
  };
}

// Judge returns why the call is refused, or "" when it may run. Anything but a silent success of the endpoint refuses.
/**
 * @param {string} _key - The property name, which the replacer does not use.
 * @param {unknown} value - The property value.
 * @returns {unknown} The value, with each whitespace run in text flattened to one space.
 */
const flattenWhitespace = (_key, value) => (typeof value === "string" ? value.replaceAll(/\s+/gu, " ") : value);

/**
 * @param {string} root - Repository root.
 * @param {string} cwd - Tool working directory.
 * @param {string} tool - Tool name.
 * @param {Record<string, unknown>} input - Tool input.
 * @param {GuardIo} [io] - Host operations.
 * @returns {string} The refusal reason, or an empty string.
 */
export function judge(root, cwd, tool, input, io = hostIo) {
  const refused = "Repository secret policy could not judge this call; tool refused.";
  try {
    const early = refusal(tool, input);
    if (early) {
      return early;
    }
    // Tool_name comes last, because the endpoint reads the last one; whitespace is flattened, so that a name after a
    // line break or tab is still a word of its own.
    const payload = JSON.stringify(
      {
        hook_event_name: "PreToolUse",
        tool_input: subject(root, cwd, tool, input, io),
        tool_name: endpointNames.get(tool) ?? "read_file",
      },
      flattenWhitespace
    );
    const run = io.spawnSync("/bin/bash", [nodePath.join(root, "scripts/agent-policy-hook.sh"), "--harness", "pi"], {
      encoding: "utf8",
      input: payload,
      timeout: 30_000,
    });
    if (run.error || run.status !== 0) {
      return refused;
    }
    return run.stdout.trim();
  } catch {
    return refused;
  }
}
