import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  surfaces as declaredSurfaces,
  localAllowed as defaultLocalAllowed,
  registry as defaultRegistry,
} from "./gates.mjs";
import { golangciLint } from "./tools.mjs";

// Commands a workflow may run without a gate selector: setup, packaging, and
// tool installation. Anything else run directly is a gate run outside the
// registry.
const nonGate = new Set([
  "setup",
  "tools",
  "vendor",
  "build",
  "release",
  "browser-install",
  "release:build",
  "browser:install",
]);
const hookSurfaces = ["pre-commit", "commit-msg", "pre-push"];
const swallowed = [/continue-on-error:\s*true/, /\|\|\s*true\b/, /\|\|\s*:(?=\s|$)/, /\bset\s+\+e\b/];
/**
 * @typedef {{existsSync: (path: string) => boolean,
 *   readdirSync: (path: string, options?: {recursive?: boolean, encoding: "utf8"}) => string[],
 *   readFileSync: (path: string, encoding: "utf8") => string}} WiringIO
 */
const defaultIo = { existsSync, readdirSync, readFileSync };

/**
 * @param {string} line
 * @returns {number}
 */
const indentOf = (line) => line.length - line.trimStart().length;
/**
 * @param {string} line
 * @returns {boolean}
 */
const isStepStart = (line) => /^\s*-\s/u.test(line);
/**
 * @param {string} path
 * @param {number} line
 * @param {string} rule
 * @param {string} field
 * @param {string} message
 * @returns {{path: string, line: number, rule: string, field: string, message: string}}
 */
const finding = (path, line, rule, field, message) => ({
  path,
  line,
  rule,
  field,
  message,
});

/** @typedef {{path: string, text: string, lines: string[], workflow: boolean}} WiringSource */
/** @typedef {{surface: string, line: number, source: WiringSource}} WiringCall */
/**
 * @param {WiringSource} source
 * @returns {WiringCall[]}
 */
function callsIn(source) {
  /** @type {WiringCall[]} */
  const calls = [];
  for (const [index, line] of source.lines.entries()) {
    for (const match of line.matchAll(/cli\.mjs\s+gate\s+(?<surface>[a-z-]+)/gu)) {
      const { surface } = match.groups ?? {};
      if (surface !== undefined) {
        calls.push({ line: index + 1, source, surface });
      }
    }
  }
  return calls;
}

// The lines a gate call can fail through: its whole hook file, or the workflow
// step that holds it.
/**
 * @param {WiringCall} call
 * @returns {[number, number]}
 */
function failureScope(call) {
  const { lines, workflow } = call.source;
  if (!workflow) return [0, lines.length - 1];
  const index = call.line - 1;
  let first = index;
  while (first > 0 && !isStepStart(lines[first] ?? "")) first -= 1;
  const stepIndent = indentOf(lines[first] ?? "");
  let last = index;
  while (last + 1 < lines.length) {
    const next = lines[last + 1] ?? "";
    if (next.trim() !== "" && indentOf(next) <= stepIndent) break;
    last += 1;
  }
  return [first, last];
}

/**
 * @param {string[]} ids
 * @param {{path: string, text: string}[]} workflows
 * @param {string} workflowDir
 * @returns {ReturnType<typeof finding>[]}
 */
function pullRequestFindings(ids, workflows, workflowDir) {
  const findings = [];
  /** @type {Map<string, {path: string, line: number}[]>} */
  const selections = new Map();
  for (const workflow of workflows) {
    workflow.text.split("\n").forEach((line, index) => {
      const at = { path: workflow.path, line: index + 1 };
      for (const match of line.matchAll(/cli\.mjs\s+gate\s+pull-request\s+--entry\s+([\w-]+)/g)) {
        const selected = match[1];
        if (selected !== undefined) selections.set(selected, [...(selections.get(selected) ?? []), at]);
      }
      for (const match of line.matchAll(/\b(?:pnpm|npm) run ([\w:-]+)|cli\.mjs\s+([\w:-]+)/g)) {
        const name = match[1] ?? match[2];
        if (name !== undefined && name !== "gate" && !nonGate.has(name))
          findings.push(finding(at.path, at.line, "W-pull-request-entry", name, "runs a gate target directly"));
      }
    });
  }
  for (const id of ids) {
    const found = selections.get(id) ?? [];
    if (found.length === 0)
      findings.push(
        finding(workflowDir, 1, "W-pull-request-entry", id, "is not run by any pull-request workflow step")
      );
    for (const extra of found.slice(1))
      findings.push(finding(extra.path, extra.line, "W-pull-request-entry", id, "is run more than once"));
  }
  for (const [id, found] of selections)
    if (!ids.includes(id))
      for (const at of found)
        findings.push(finding(at.path, at.line, "W-pull-request-entry", id, "selects no pull-request entry"));
  return findings;
}

// Checks the registry against the hook and workflow texts that dispatch it.
// Returns one finding per problem; an empty list means the wiring holds.
/**
 * @param {{registry?: {id: string, surfaces: string[]}[], localAllowed?: Record<string, string[]>, surfaces?: string[],
 *   registryPath?: string, registryText?: string, workflowDir?: string, hooks?: {path: string, text: string}[],
 *   workflows?: {path: string, text: string}[], pinFiles?: Record<string, string> | null,
 *   contributing?: string | null}} options
 * @returns {ReturnType<typeof finding>[]}
 */
export function checkWiring({
  registry = defaultRegistry,
  localAllowed = defaultLocalAllowed,
  surfaces = declaredSurfaces,
  registryPath = "scripts/gates.mjs",
  registryText = "",
  workflowDir = ".github/workflows",
  hooks = [],
  workflows = [],
  pinFiles = null,
  contributing = null,
}) {
  /** @param {string} surface */
  const entriesOf = (surface) => registry.filter((entry) => entry.surfaces.includes(surface));
  /** @param {string} id */
  const registryLine = (id) => {
    const index = registryText.split("\n").findIndex((line) => new RegExp(`(id:\\s*|entry\\(\\s*)"${id}"`).test(line));
    return index < 0 ? 1 : index + 1;
  };
  const sources = [
    ...hooks.map((hook) => ({
      ...hook,
      lines: hook.text.split("\n"),
      workflow: false,
    })),
    ...workflows.map((flow) => ({
      ...flow,
      lines: flow.text.split("\n"),
      workflow: true,
    })),
  ];
  const calls = sources.flatMap(callsIn);
  const findings = [];
  const seen = new Set();

  for (const surface of surfaces) {
    const [firstEntry] = entriesOf(surface);
    if (!firstEntry) continue;
    if (calls.some((call) => call.surface === surface)) continue;
    findings.push(
      finding(
        registryPath,
        registryLine(firstEntry.id),
        "W01",
        surface,
        `has entries and no hook or workflow step calls gate ${surface}`
      )
    );
  }

  for (const call of calls)
    if (!surfaces.includes(call.surface))
      findings.push(
        finding(call.source.path, call.line, "W02", call.surface, "calls a surface the registry does not declare")
      );

  if (
    entriesOf("pull-request").length > 0 &&
    !calls.some((call) => call.source.workflow && call.surface === "pull-request")
  )
    findings.push(
      finding(workflowDir, 1, "W03", "pull-request", "has entries and no workflow step calls gate pull-request")
    );

  for (const surface of hookSurfaces) {
    if (entriesOf(surface).length === 0) continue;
    const file = `.husky/${surface}`;
    if (!hooks.some((hook) => hook.path === file))
      findings.push(finding(file, 1, "W04", surface, "has entries and no matching hook file"));
  }

  for (const call of calls) {
    const [first, last] = failureScope(call);
    for (let index = first; index <= last; index += 1) {
      if (!swallowed.some((pattern) => pattern.test(call.source.lines[index] ?? ""))) continue;
      const key = `${call.source.path}:${index + 1}`;
      if (seen.has(key)) continue;
      seen.add(key);
      findings.push(
        finding(call.source.path, index + 1, "W05", call.surface, "can never fail: its gate call cannot stop the run")
      );
    }
  }

  for (const surface of Object.keys(localAllowed)) {
    const allowed = localAllowed[surface] ?? [];
    for (const entry of entriesOf(surface))
      if (!allowed.includes(entry.id))
        findings.push(
          finding(
            registryPath,
            registryLine(entry.id),
            "W07",
            surface,
            `entry ${entry.id} is outside the allowed list for ${surface} (${allowed.join(", ") || "none"})`
          )
        );
  }

  findings.push(
    ...pullRequestFindings(
      entriesOf("pull-request").map((entry) => entry.id),
      workflows,
      workflowDir
    )
  );
  if (pinFiles !== null) findings.push(...golangciPinFindings(pinFiles));
  if (contributing !== null) findings.push(...inventoryFindings(contributing, registry));
  return findings;
}

// The golangci-lint version is stated only in scripts/tools.mjs. The scan reads the documents, scripts, and workflows
// that could repeat it; test code is not scanned, because its fixtures may quote a pin on purpose.
const pinOwner = "scripts/tools.mjs";
const pinDirectories = ["doc", "docs", "scripts", ".github"];
const pinTopFiles = ["AGENTS.md", "CONTRIBUTING.md", "README.md", "package.json", "repo-config.yml", ".golangci.yml"];
const pinExtension = /\.(md|yml|yaml|json|mjs|js|txt)$/;

// One finding for each line of a scanned file that states the pinned version outside its owner.
/**
 * @param {Record<string, string>} files
 * @param {string} [version]
 * @returns {ReturnType<typeof finding>[]}
 */
export function golangciPinFindings(files, version = golangciLint.version) {
  /** @type {ReturnType<typeof finding>[]} */
  const findings = [];
  for (const [path, text] of Object.entries(files)) {
    if (path === pinOwner) continue;
    text.split("\n").forEach((line, index) => {
      if (line.includes(version))
        findings.push(
          finding(path, index + 1, "W-golangci-pin", version, `states the golangci-lint version outside ${pinOwner}`)
        );
    });
  }
  return findings;
}

// The rows of the Gate inventory table, the one table under its heading in CONTRIBUTING.md.
/**
 * @param {string} markdown
 * @returns {{id: string, surfaces: string | undefined, line: number}[]}
 */
export function inventoryRows(markdown) {
  const lines = markdown.split("\n");
  const start = lines.indexOf("## Gate inventory");
  if (start < 0) return [];
  const rows = [];
  for (let index = start + 1; index < lines.length && !(lines[index] ?? "").startsWith("## "); index += 1) {
    const line = lines[index] ?? "";
    if (!line.startsWith("|")) continue;
    const cells = line
      .slice(1, -1)
      .split("|")
      .map((cell) => cell.trim());
    const first = cells[0] ?? "";
    if (first === "Entry" || /^:?-+:?$/.test(first)) continue;
    rows.push({
      id: first.replace(/`/g, ""),
      surfaces: cells[1],
      line: index + 1,
    });
  }
  return rows;
}

// Each registry entry has one row that names its surfaces, and the table holds no other row.
/**
 * @param {string} markdown
 * @param {{id: string, surfaces: string[]}[]} [entries]
 * @returns {ReturnType<typeof finding>[]}
 */
export function inventoryFindings(markdown, entries = defaultRegistry) {
  const rows = inventoryRows(markdown);
  const at = "CONTRIBUTING.md";
  const findings = [];
  for (const entry of entries) {
    const surfaces = entry.surfaces.join(", ");
    const row = rows.find((candidate) => candidate.id === entry.id);
    if (row === undefined) findings.push(finding(at, 1, "W-inventory", entry.id, "has no row in the gate inventory"));
    else if (row.surfaces !== surfaces)
      findings.push(finding(at, row.line, "W-inventory", entry.id, `lists surfaces ${row.surfaces}, not ${surfaces}`));
  }
  for (const row of rows)
    if (!entries.some((entry) => entry.id === row.id))
      findings.push(finding(at, row.line, "W-inventory", row.id, "has a row the registry does not declare"));
  return findings;
}

/** @param {ReturnType<typeof finding>} item @returns {string} */
export const formatFinding = (item) => `${item.path}:${item.line} ${item.rule} ${item.field} ${item.message}`;

// Reads the hook directory and the workflow directory the check names.
/**
 * @param {string} root
 * @param {WiringIO} [io]
 * @returns {{registryText: string, hooks: {path: string, text: string}[], workflows: {path: string, text: string}[]}}
 */
export function loadWiring(root, io = defaultIo) {
  /** @param {string} dir @param {(name: string) => boolean} keep */
  const listed = (dir, keep) => {
    if (!io.existsSync(join(root, dir))) return [];
    return io
      .readdirSync(join(root, dir))
      .filter(keep)
      .sort()
      .map((name) => ({
        path: `${dir}/${name}`,
        text: io.readFileSync(join(root, dir, name), "utf8"),
      }));
  };
  return {
    registryText: io.existsSync(join(root, "scripts/gates.mjs"))
      ? io.readFileSync(join(root, "scripts/gates.mjs"), "utf8")
      : "",
    hooks: listed(".husky", (name) => !name.endsWith(".md")),
    workflows: listed(".github/workflows", (name) => /\.ya?ml$/.test(name)),
  };
}

/**
 * @param {string} root
 * @param {WiringIO} [io]
 * @returns {ReturnType<typeof finding>[]}
 */
export function runWiring(root, io = defaultIo) {
  return checkWiring({ ...loadWiring(root, io), ...loadScanned(root, io) });
}

// Reads the files that could repeat the golangci-lint pin, and CONTRIBUTING.md for its gate inventory.
/**
 * @param {string} root
 * @param {WiringIO} [io]
 * @returns {{pinFiles: Record<string, string>, contributing: string}}
 */
export function loadScanned(root, io = defaultIo) {
  /** @param {string} path */
  const read = (path) => io.readFileSync(join(root, path), "utf8");
  /** @type {Record<string, string>} */
  const pinFiles = {};
  for (const name of pinTopFiles) if (io.existsSync(join(root, name))) pinFiles[name] = read(name);
  for (const dir of pinDirectories) {
    if (!io.existsSync(join(root, dir))) continue;
    for (const name of io.readdirSync(join(root, dir), { recursive: true, encoding: "utf8" }))
      if (pinExtension.test(name)) pinFiles[`${dir}/${name}`] = read(`${dir}/${name}`);
  }
  const contributing = io.existsSync(join(root, "CONTRIBUTING.md")) ? read("CONTRIBUTING.md") : "";
  return { pinFiles, contributing };
}
