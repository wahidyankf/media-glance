import { existsSync, readdirSync, readFileSync } from "node:fs";
import nodePath from "node:path";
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
const swallowed = [/continue-on-error:\s*true/u, /\|\|\s*true\b/u, /\|\|\s*:(?=\s|$)/u, /\bset\s+\+e\b/u];
/**
 * @typedef {{existsSync: (path: string) => boolean,
 *   readdirSync: (path: string, options?: {recursive?: boolean, encoding: "utf8"}) => string[],
 *   readFileSync: (path: string, encoding: "utf8") => string}} WiringIO
 */
const defaultIo = { existsSync, readFileSync, readdirSync };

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
  field,
  line,
  message,
  path,
  rule,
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
  if (!workflow) {
    return [0, lines.length - 1];
  }
  const index = call.line - 1;
  let first = index;
  while (first > 0 && !isStepStart(lines[first] ?? "")) {
    first -= 1;
  }
  const stepIndent = indentOf(lines[first] ?? "");
  let last = index;
  while (last + 1 < lines.length) {
    const next = lines[last + 1] ?? "";
    if (next.trim() !== "" && indentOf(next) <= stepIndent) {
      break;
    }
    last += 1;
  }
  return [first, last];
}

/**
 * @param {{path: string, text: string}} workflow
 * @param {Map<string, {path: string, line: number}[]>} selections
 * @param {ReturnType<typeof finding>[]} findings
 * @returns {void}
 */
function collectWorkflowCalls(workflow, selections, findings) {
  for (const [index, line] of workflow.text.split("\n").entries()) {
    const at = { line: index + 1, path: workflow.path };
    for (const match of line.matchAll(/cli\.mjs\s+gate\s+pull-request\s+--entry\s+(?<selected>[\w-]+)/gu)) {
      const { selected } = match.groups ?? {};
      if (selected !== undefined) {
        selections.set(selected, [...(selections.get(selected) ?? []), at]);
      }
    }
    for (const match of line.matchAll(/\b(?:pnpm|npm) run (?<script>[\w:-]+)|cli\.mjs\s+(?<command>[\w:-]+)/gu)) {
      const name = match.groups?.script ?? match.groups?.command;
      if (name !== undefined && name !== "gate" && !nonGate.has(name)) {
        findings.push(finding(at.path, at.line, "W-pull-request-entry", name, "runs a gate target directly"));
      }
    }
  }
}

/**
 * @param {string[]} ids
 * @param {{path: string, text: string}[]} workflows
 * @param {string} workflowDir
 * @returns {ReturnType<typeof finding>[]}
 */
function pullRequestFindings(ids, workflows, workflowDir) {
  /** @type {ReturnType<typeof finding>[]} */
  const findings = [];
  /** @type {Map<string, {path: string, line: number}[]>} */
  const selections = new Map();
  for (const workflow of workflows) {
    collectWorkflowCalls(workflow, selections, findings);
  }
  for (const id of ids) {
    const found = selections.get(id) ?? [];
    if (found.length === 0) {
      findings.push(
        finding(workflowDir, 1, "W-pull-request-entry", id, "is not run by any pull-request workflow step")
      );
    }
    for (const extra of found.slice(1)) {
      findings.push(finding(extra.path, extra.line, "W-pull-request-entry", id, "is run more than once"));
    }
  }
  for (const [id, found] of selections) {
    if (!ids.includes(id)) {
      for (const at of found) {
        findings.push(finding(at.path, at.line, "W-pull-request-entry", id, "selects no pull-request entry"));
      }
    }
  }
  return findings;
}

// The golangci-lint version is stated only in scripts/tools.mjs. The scan reads the documents, scripts, and workflows
// that could repeat it; test code is not scanned, because its fixtures may quote a pin on purpose.
const pinOwner = "scripts/tools.mjs";
const pinDirectories = ["doc", "docs", "scripts", ".github"];
const pinTopFiles = ["AGENTS.md", "CONTRIBUTING.md", "README.md", "package.json", "repo-config.yml", ".golangci.yml"];
const pinExtension = /\.(?:md|yml|yaml|json|mjs|js|txt)$/u;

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
    if (path === pinOwner) {
      continue;
    }
    for (const [index, line] of text.split("\n").entries()) {
      if (line.includes(version)) {
        findings.push(
          finding(path, index + 1, "W-golangci-pin", version, `states the golangci-lint version outside ${pinOwner}`)
        );
      }
    }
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
  if (start === -1) {
    return [];
  }
  const rows = [];
  for (let index = start + 1; index < lines.length && !(lines[index] ?? "").startsWith("## "); index += 1) {
    const line = lines[index] ?? "";
    if (!line.startsWith("|")) {
      continue;
    }
    const cells = line
      .slice(1, -1)
      .split("|")
      .map((cell) => cell.trim());
    const first = cells[0] ?? "";
    if (first === "Entry" || /^:?-+:?$/u.test(first)) {
      continue;
    }
    rows.push({
      id: first.replaceAll("`", ""),
      line: index + 1,
      surfaces: cells[1],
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
    if (row === undefined) {
      findings.push(finding(at, 1, "W-inventory", entry.id, "has no row in the gate inventory"));
    } else if (row.surfaces !== surfaces) {
      findings.push(finding(at, row.line, "W-inventory", entry.id, `lists surfaces ${row.surfaces}, not ${surfaces}`));
    }
  }
  for (const row of rows) {
    if (!entries.some((entry) => entry.id === row.id)) {
      findings.push(finding(at, row.line, "W-inventory", row.id, "has a row the registry does not declare"));
    }
  }
  return findings;
}

/**
 * @param {WiringCall[]} calls
 * @returns {ReturnType<typeof finding>[]}
 */
function swallowedGateFindings(calls) {
  const findings = [];
  const seen = new Set();
  for (const call of calls) {
    const [first, last] = failureScope(call);
    for (let index = first; index <= last; index += 1) {
      if (!swallowed.some((pattern) => pattern.test(call.source.lines[index] ?? ""))) {
        continue;
      }
      const key = `${call.source.path}:${index + 1}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      findings.push(
        finding(call.source.path, index + 1, "W05", call.surface, "can never fail: its gate call cannot stop the run")
      );
    }
  }

  return findings;
}

/**
 * @param {Record<string, string[]>} localAllowed
 * @param {(surface: string) => {id: string, surfaces: string[]}[]} entriesOf
 * @param {string} registryPath
 * @param {(id: string) => number} registryLine
 * @returns {ReturnType<typeof finding>[]}
 */
function localGateFindings(localAllowed, entriesOf, registryPath, registryLine) {
  const findings = [];
  for (const surface of Object.keys(localAllowed)) {
    const allowed = localAllowed[surface] ?? [];
    for (const entry of entriesOf(surface)) {
      if (!allowed.includes(entry.id)) {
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
    }
  }

  return findings;
}

/**
 * @param {(surface: string) => {id: string, surfaces: string[]}[]} entriesOf
 * @param {{path: string, text: string}[]} hooks
 * @returns {ReturnType<typeof finding>[]}
 */
function missingHookFindings(entriesOf, hooks) {
  const findings = [];
  for (const surface of hookSurfaces) {
    if (entriesOf(surface).length === 0) {
      continue;
    }
    const file = `.husky/${surface}`;
    if (!hooks.some((hook) => hook.path === file)) {
      findings.push(finding(file, 1, "W04", surface, "has entries and no matching hook file"));
    }
  }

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
  /**
   * @param {string} surface
   * @returns {{id: string, surfaces: string[]}[]}
   */
  const entriesOf = (surface) => registry.filter((entry) => entry.surfaces.includes(surface));
  /**
   * @param {string} id
   * @returns {number}
   */
  const registryLine = (id) => {
    const index = registryText
      .split("\n")
      .findIndex((line) =>
        new RegExp(`(?:id:\\s*|entry\\(\\s*)"${id.replaceAll(/[\\^$.*+?()[\]{}|]/gu, String.raw`\$&`)}"`, "u").test(
          line
        )
      );
    return index === -1 ? 1 : index + 1;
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
  const calls = sources.flatMap((source) => callsIn(source));
  const findings = [];

  for (const surface of surfaces) {
    const [firstEntry] = entriesOf(surface);
    if (!firstEntry) {
      continue;
    }
    if (calls.some((call) => call.surface === surface)) {
      continue;
    }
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

  for (const call of calls) {
    if (!surfaces.includes(call.surface)) {
      findings.push(
        finding(call.source.path, call.line, "W02", call.surface, "calls a surface the registry does not declare")
      );
    }
  }

  if (
    entriesOf("pull-request").length > 0 &&
    !calls.some((call) => call.source.workflow && call.surface === "pull-request")
  ) {
    findings.push(
      finding(workflowDir, 1, "W03", "pull-request", "has entries and no workflow step calls gate pull-request")
    );
  }

  findings.push(
    ...missingHookFindings(entriesOf, hooks),
    ...swallowedGateFindings(calls),
    ...localGateFindings(localAllowed, entriesOf, registryPath, registryLine),
    ...pullRequestFindings(
      entriesOf("pull-request").map((entry) => entry.id),
      workflows,
      workflowDir
    )
  );
  if (pinFiles !== null) {
    findings.push(...golangciPinFindings(pinFiles));
  }
  if (contributing !== null) {
    findings.push(...inventoryFindings(contributing, registry));
  }
  return findings;
}

/**
 * @param {ReturnType<typeof finding>} item
 * @returns {string}
 */
export const formatFinding = (item) => `${item.path}:${item.line} ${item.rule} ${item.field} ${item.message}`;

// Reads the hook directory and the workflow directory the check names.
/**
 * @param {string} root
 * @param {WiringIO} [io]
 * @returns {{registryText: string, hooks: {path: string, text: string}[], workflows: {path: string, text: string}[]}}
 */
export function loadWiring(root, io = defaultIo) {
  /**
   * @param {string} dir
   * @param {(name: string) => boolean} keep
   * @returns {{path: string, text: string}[]}
   */
  const listed = (dir, keep) => {
    if (!io.existsSync(nodePath.join(root, dir))) {
      return [];
    }
    return io
      .readdirSync(nodePath.join(root, dir))
      .filter((name) => keep(name))
      .toSorted()
      .map((name) => ({
        path: `${dir}/${name}`,
        text: io.readFileSync(nodePath.join(root, dir, name), "utf8"),
      }));
  };
  const registryText = io.existsSync(nodePath.join(root, "scripts/gates.mjs"))
    ? io.readFileSync(nodePath.join(root, "scripts/gates.mjs"), "utf8")
    : "";
  return {
    hooks: listed(".husky", (name) => !name.endsWith(".md")),
    registryText,
    workflows: listed(".github/workflows", (name) => /\.ya?ml$/u.test(name)),
  };
}

// Reads the files that could repeat the golangci-lint pin, and CONTRIBUTING.md for its gate inventory.
/**
 * @param {string} root
 * @param {WiringIO} [io]
 * @returns {{pinFiles: Record<string, string>, contributing: string}}
 */
export function loadScanned(root, io = defaultIo) {
  /**
   * @param {string} path
   * @returns {string}
   */
  const read = (path) => io.readFileSync(nodePath.join(root, path), "utf8");
  /** @type {Record<string, string>} */
  const pinFiles = {};
  for (const name of pinTopFiles) {
    if (io.existsSync(nodePath.join(root, name))) {
      pinFiles[name] = read(name);
    }
  }
  for (const dir of pinDirectories) {
    if (!io.existsSync(nodePath.join(root, dir))) {
      continue;
    }
    for (const name of io.readdirSync(nodePath.join(root, dir), { encoding: "utf8", recursive: true })) {
      if (pinExtension.test(name)) {
        pinFiles[`${dir}/${name}`] = read(`${dir}/${name}`);
      }
    }
  }
  const contributing = io.existsSync(nodePath.join(root, "CONTRIBUTING.md")) ? read("CONTRIBUTING.md") : "";
  return { contributing, pinFiles };
}

/**
 * @param {string} root
 * @param {WiringIO} [io]
 * @returns {ReturnType<typeof finding>[]}
 */
export function runWiring(root, io = defaultIo) {
  return checkWiring({ ...loadWiring(root, io), ...loadScanned(root, io) });
}
