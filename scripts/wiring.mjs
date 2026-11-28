import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  surfaces as declaredSurfaces,
  localAllowed as defaultLocalAllowed,
  registry as defaultRegistry,
} from "./gates.mjs";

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
const swallowed = [
  /continue-on-error:\s*true/,
  /\|\|\s*true\b/,
  /\|\|\s*:(?=\s|$)/,
  /\bset\s+\+e\b/,
];
const defaultIo = { existsSync, readdirSync, readFileSync };

const indentOf = (line) => line.length - line.trimStart().length;
const isStepStart = (line) => /^\s*-\s/.test(line);
const finding = (path, line, rule, field, message) => ({
  path,
  line,
  rule,
  field,
  message,
});

function callsIn(source) {
  const calls = [];
  source.lines.forEach((line, index) => {
    for (const match of line.matchAll(/cli\.mjs\s+gate\s+([a-z-]+)/g))
      calls.push({ surface: match[1], line: index + 1, source });
  });
  return calls;
}

// The lines a gate call can fail through: its whole hook file, or the workflow
// step that holds it.
function failureScope(call) {
  const { lines, workflow } = call.source;
  if (!workflow) return [0, lines.length - 1];
  const index = call.line - 1;
  let first = index;
  while (first > 0 && !isStepStart(lines[first])) first -= 1;
  const stepIndent = indentOf(lines[first]);
  let last = index;
  while (last + 1 < lines.length) {
    const next = lines[last + 1];
    if (next.trim() !== "" && indentOf(next) <= stepIndent) break;
    last += 1;
  }
  return [first, last];
}

function pullRequestFindings(ids, workflows, workflowDir) {
  const findings = [];
  const selections = new Map();
  for (const workflow of workflows) {
    workflow.text.split("\n").forEach((line, index) => {
      const at = { path: workflow.path, line: index + 1 };
      for (const match of line.matchAll(
        /cli\.mjs\s+gate\s+pull-request\s+--entry\s+([\w-]+)/g,
      ))
        selections.set(match[1], [...(selections.get(match[1]) ?? []), at]);
      for (const match of line.matchAll(
        /\bnpm run ([\w:-]+)|cli\.mjs\s+([\w:-]+)/g,
      )) {
        const name = match[1] ?? match[2];
        if (name !== "gate" && !nonGate.has(name))
          findings.push(
            finding(
              at.path,
              at.line,
              "W-pull-request-entry",
              name,
              "runs a gate target directly",
            ),
          );
      }
    });
  }
  for (const id of ids) {
    const found = selections.get(id) ?? [];
    if (found.length === 0)
      findings.push(
        finding(
          workflowDir,
          1,
          "W-pull-request-entry",
          id,
          "is not run by any pull-request workflow step",
        ),
      );
    for (const extra of found.slice(1))
      findings.push(
        finding(
          extra.path,
          extra.line,
          "W-pull-request-entry",
          id,
          "is run more than once",
        ),
      );
  }
  for (const [id, found] of selections)
    if (!ids.includes(id))
      for (const at of found)
        findings.push(
          finding(
            at.path,
            at.line,
            "W-pull-request-entry",
            id,
            "selects no pull-request entry",
          ),
        );
  return findings;
}

// Checks the registry against the hook and workflow texts that dispatch it.
// Returns one finding per problem; an empty list means the wiring holds.
export function checkWiring({
  registry = defaultRegistry,
  localAllowed = defaultLocalAllowed,
  surfaces = declaredSurfaces,
  registryPath = "scripts/gates.mjs",
  registryText = "",
  workflowDir = ".github/workflows",
  hooks = [],
  workflows = [],
}) {
  const entriesOf = (surface) =>
    registry.filter((entry) => entry.surfaces.includes(surface));
  const registryLine = (id) => {
    const index = registryText
      .split("\n")
      .findIndex((line) =>
        new RegExp(`(id:\\s*|entry\\(\\s*)"${id}"`).test(line),
      );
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
    if (entriesOf(surface).length === 0) continue;
    if (calls.some((call) => call.surface === surface)) continue;
    findings.push(
      finding(
        registryPath,
        registryLine(entriesOf(surface)[0].id),
        "W01",
        surface,
        `has entries and no hook or workflow step calls gate ${surface}`,
      ),
    );
  }

  for (const call of calls)
    if (!surfaces.includes(call.surface))
      findings.push(
        finding(
          call.source.path,
          call.line,
          "W02",
          call.surface,
          "calls a surface the registry does not declare",
        ),
      );

  if (
    entriesOf("pull-request").length > 0 &&
    !calls.some(
      (call) => call.source.workflow && call.surface === "pull-request",
    )
  )
    findings.push(
      finding(
        workflowDir,
        1,
        "W03",
        "pull-request",
        "has entries and no workflow step calls gate pull-request",
      ),
    );

  for (const surface of hookSurfaces) {
    if (entriesOf(surface).length === 0) continue;
    const file = `.husky/${surface}`;
    if (!hooks.some((hook) => hook.path === file))
      findings.push(
        finding(
          file,
          1,
          "W04",
          surface,
          "has entries and no matching hook file",
        ),
      );
  }

  for (const call of calls) {
    const [first, last] = failureScope(call);
    for (let index = first; index <= last; index += 1) {
      if (!swallowed.some((pattern) => pattern.test(call.source.lines[index])))
        continue;
      const key = `${call.source.path}:${index + 1}`;
      if (seen.has(key)) continue;
      seen.add(key);
      findings.push(
        finding(
          call.source.path,
          index + 1,
          "W05",
          call.surface,
          "can never fail: its gate call cannot stop the run",
        ),
      );
    }
  }

  for (const surface of Object.keys(localAllowed)) {
    const allowed = localAllowed[surface];
    for (const entry of entriesOf(surface))
      if (!allowed.includes(entry.id))
        findings.push(
          finding(
            registryPath,
            registryLine(entry.id),
            "W07",
            surface,
            `entry ${entry.id} is outside the allowed list for ${surface} (${allowed.join(", ") || "none"})`,
          ),
        );
  }

  findings.push(
    ...pullRequestFindings(
      entriesOf("pull-request").map((entry) => entry.id),
      workflows,
      workflowDir,
    ),
  );
  return findings;
}

export const formatFinding = (item) =>
  `${item.path}:${item.line} ${item.rule} ${item.field} ${item.message}`;

// Reads the hook directory and the workflow directory the check names.
export function loadWiring(root, io = defaultIo) {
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

export function runWiring(root, io = defaultIo) {
  return checkWiring(loadWiring(root, io));
}
