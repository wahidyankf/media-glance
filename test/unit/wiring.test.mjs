import assert from "node:assert/strict";
import test from "node:test";
import { checkWiring, formatFinding, loadScanned, loadWiring, runWiring } from "#scripts/wiring.mjs";

const REGISTRY_TEXT = [
  "export const registry = [",
  '  { id: "format-staged", surfaces: ["pre-commit"] },',
  '  { id: "commit-message", surfaces: ["commit-msg"] },',
  '  { id: "leak-scan", surfaces: ["pre-push"] },',
  '  { id: "lint-format", surfaces: ["pull-request"] },',
  "];",
].join("\n");
const registry = [
  { id: "format-staged", surfaces: ["pre-commit"] },
  { id: "commit-message", surfaces: ["commit-msg"] },
  { id: "leak-scan", surfaces: ["pre-push"] },
  { id: "lint-format", surfaces: ["pull-request"] },
];
const WORKFLOW = [
  "name: Check",
  "jobs:",
  "  quality:",
  "    steps:",
  "      - name: Lint and format",
  "        run: node scripts/cli.mjs gate pull-request --entry lint-format",
  "",
].join("\n");
const hooks = [
  {
    path: ".husky/pre-commit",
    text: "#!/usr/bin/env bash\nset -euo pipefail\nnode scripts/cli.mjs gate pre-commit\n",
  },
  {
    path: ".husky/commit-msg",
    text: '#!/usr/bin/env bash\nnode scripts/cli.mjs gate commit-msg --message-file "$1"\n',
  },
  {
    path: ".husky/pre-push",
    text: "#!/usr/bin/env bash\nnode scripts/cli.mjs gate pre-push --push-updates-stdin\n",
  },
];
const workflows = [{ path: ".github/workflows/check.yml", text: WORKFLOW }];
const base = { hooks, registry, registryText: REGISTRY_TEXT, workflows };
/**
 * @param {ReturnType<typeof checkWiring>} findings
 * @returns {string[]}
 */
const rulesOf = (findings) => findings.map((finding) => finding.rule);
/**
 * @param {ReturnType<typeof checkWiring>} findings
 * @param {string} rule
 * @returns {ReturnType<typeof checkWiring>}
 */
const only = (findings, rule) => findings.filter((f) => f.rule === rule);

await test("a tree where every rule holds has no findings", () => {
  assert.deepEqual(checkWiring(base), []);
});

await test("W01 names a surface with entries that no hook or workflow step calls", () => {
  const findings = checkWiring({
    ...base,
    hooks: hooks.filter((hook) => hook.path !== ".husky/pre-push"),
  });
  const [w01] = only(findings, "W01");
  assert.ok(w01);
  assert.equal(w01.field, "pre-push");
  assert.equal(w01.path, "scripts/gates.mjs");
  const prePushRegistryLine = 4;
  assert.equal(w01.line, prePushRegistryLine);
  assert.deepEqual(only(findings, "W01").length, 1);
});

await test("W01 is satisfied by a workflow step that calls the surface", () => {
  const scheduled = [...registry, { id: "e2e", surfaces: ["scheduled"] }];
  const findings = checkWiring({
    ...base,
    registry: scheduled,
    workflows: [
      ...workflows,
      {
        path: ".github/workflows/e2e.yml",
        text: "jobs:\n  e2e:\n    steps:\n      - run: node scripts/cli.mjs gate scheduled --entry e2e\n",
      },
    ],
  });
  assert.deepEqual(only(findings, "W01"), []);
});

await test("W02 names a hook or workflow step that calls an undeclared surface", () => {
  const findings = checkWiring({
    ...base,
    hooks: [
      ...hooks,
      {
        path: ".husky/post-merge",
        text: "node scripts/cli.mjs gate nightly\n",
      },
    ],
  });
  const [w02] = only(findings, "W02");
  assert.ok(w02);
  assert.equal(w02.path, ".husky/post-merge");
  assert.equal(w02.line, 1);
  assert.equal(w02.field, "nightly");
});

await test("W03 names a pull-request surface with entries and no workflow step", () => {
  const findings = checkWiring({
    ...base,
    workflows: [
      {
        path: ".github/workflows/check.yml",
        text: "jobs:\n  x:\n    steps:\n      - run: echo\n",
      },
    ],
  });
  const [w03] = only(findings, "W03");
  assert.ok(w03);
  assert.equal(w03.path, ".github/workflows");
  assert.equal(w03.field, "pull-request");
  assert.deepEqual(only(checkWiring(base), "W03"), []);
});

await test("W04 names a local surface with entries and no matching hook file", () => {
  const findings = checkWiring({
    ...base,
    hooks: hooks.filter((hook) => hook.path !== ".husky/commit-msg"),
  });
  const [w04] = only(findings, "W04");
  assert.ok(w04);
  assert.equal(w04.path, ".husky/commit-msg");
  assert.equal(w04.field, "commit-msg");
});

await test("W04 ignores a local surface that holds no entries", () => {
  const findings = checkWiring({
    ...base,
    hooks: hooks.filter((hook) => hook.path !== ".husky/commit-msg"),
    registry: registry.filter((entry) => entry.id !== "commit-message"),
  });
  assert.deepEqual(only(findings, "W04"), []);
});

await test("W05 rejects a workflow step that calls the gate and cannot fail", () => {
  const text = [
    "jobs:",
    "  quality:",
    "    steps:",
    "      - name: Lint and format",
    "        continue-on-error: true",
    "        run: node scripts/cli.mjs gate pull-request --entry lint-format",
    "      - name: Other",
    "        run: echo ok || true",
    "",
  ].join("\n");
  const findings = checkWiring({
    ...base,
    workflows: [{ path: ".github/workflows/check.yml", text }],
  });
  const [w05] = only(findings, "W05");
  assert.ok(w05);
  assert.equal(only(findings, "W05").length, 1);
  const swallowedWorkflowLine = 5;
  assert.equal(w05.line, swallowedWorkflowLine);
  assert.equal(w05.field, "pull-request");
});

await test("W05 rejects a call that is followed by a swallowing construct on its own line", () => {
  for (const tail of ["|| true", "|| :"]) {
    const text = `jobs:\n  quality:\n    steps:\n      - run: node scripts/cli.mjs gate pull-request --entry lint-format ${tail}\n`;
    const findings = checkWiring({
      ...base,
      workflows: [{ path: ".github/workflows/check.yml", text }],
    });
    assert.equal(only(findings, "W05").length, 1, tail);
  }
});

await test("W05 rejects a hook that calls the gate under set +e", () => {
  const text = "#!/usr/bin/env bash\nset +e\nnode scripts/cli.mjs gate pre-push --push-updates-stdin\n";
  const findings = checkWiring({
    ...base,
    hooks: [{ path: ".husky/pre-push", text }],
  });
  const [w05] = only(findings, "W05");
  assert.ok(w05);
  assert.equal(w05.path, ".husky/pre-push");
  const swallowedHookLine = 2;
  assert.equal(w05.line, swallowedHookLine);
});

await test("W05 reports one shared failure-swallowing line for multiple hook gate calls", () => {
  const text = [
    "#!/usr/bin/env bash",
    "set +e",
    "node scripts/cli.mjs gate pre-push --push-updates-stdin",
    "node scripts/cli.mjs gate pre-push --push-updates-stdin",
    "",
  ].join("\n");
  const findings = checkWiring({
    ...base,
    hooks: [{ path: ".husky/pre-push", text }],
  });
  const matches = only(findings, "W05");
  assert.equal(matches.length, 1);
  const [finding] = matches;
  assert.ok(finding);
  assert.equal(finding.path, ".husky/pre-push");
  const swallowedHookLine = 2;
  assert.equal(finding.line, swallowedHookLine);
  assert.equal(finding.field, "pre-push");
});

await test("W05 does not reject a hook without a gate call that swallows another command", () => {
  const findings = checkWiring({
    ...base,
    hooks: [...hooks, { path: ".husky/post-merge", text: "set +e\nnpm run noop || true\n" }],
  });
  assert.deepEqual(only(findings, "W05"), []);
});

await test("W07 names a pre-push entry outside the default allowed list", () => {
  const findings = checkWiring({
    ...base,
    registry: [...registry, { id: "unit", surfaces: ["pre-push"] }, { id: "fast", surfaces: ["pre-push"] }],
    registryText: `${REGISTRY_TEXT}\n  { id: "unit", surfaces: ["pre-push"] },\n  { id: "fast", surfaces: ["pre-push"] },`,
  });
  const w07 = only(findings, "W07");
  assert.deepEqual(
    w07.map((f) => f.field),
    ["pre-push", "pre-push"]
  );
  assert.ok(w07[0]);
  assert.ok(w07[1]);
  assert.match(w07[0].message, /unit/u);
  assert.match(w07[1].message, /fast/u);
  const unitRegistryLine = 7;
  assert.equal(w07[0].line, unitRegistryLine);
});

await test("W07 uses a declared per-surface allowed list in place of the default", () => {
  const findings = checkWiring({
    ...base,
    localAllowed: { "pre-push": ["leak-scan", "unit"] },
    registry: [...registry, { id: "unit", surfaces: ["pre-push"] }],
  });
  assert.deepEqual(only(findings, "W07"), []);
});

await test("W-pull-request-entry flags a pull-request entry that no step selects", () => {
  const findings = checkWiring({
    ...base,
    registry: [...registry, { id: "wiring", surfaces: ["pull-request"] }],
  });
  const [finding] = only(findings, "W-pull-request-entry");
  assert.ok(finding);
  assert.equal(finding.field, "wiring");
  assert.equal(finding.path, ".github/workflows");
  assert.match(finding.message, /not run/u);
});

await test("W-pull-request-entry flags an entry selected in two steps", () => {
  const text = `${WORKFLOW}      - run: node scripts/cli.mjs gate pull-request --entry lint-format\n`;
  const findings = checkWiring({
    ...base,
    workflows: [{ path: ".github/workflows/check.yml", text }],
  });
  const [finding] = only(findings, "W-pull-request-entry");
  assert.ok(finding);
  assert.equal(finding.field, "lint-format");
  const secondSelectionLine = 7;
  assert.equal(finding.line, secondSelectionLine);
  assert.match(finding.message, /more than once/u);
});

await test("W-pull-request-entry flags a selector that names no pull-request entry", () => {
  const text = `${WORKFLOW}      - run: node scripts/cli.mjs gate pull-request --entry ghost\n`;
  const findings = checkWiring({
    ...base,
    workflows: [{ path: ".github/workflows/check.yml", text }],
  });
  const [finding] = only(findings, "W-pull-request-entry");
  assert.ok(finding);
  assert.equal(finding.field, "ghost");
  assert.match(finding.message, /selects no pull-request entry/u);
});

await test("W-pull-request-entry flags a gate target run as a raw command, but not setup", () => {
  const text = [
    "jobs:",
    "  quality:",
    "    steps:",
    "      - run: pnpm run setup",
    "      - run: pnpm run test:quick",
    "      - run: npm run test:quick",
    "      - run: node scripts/cli.mjs unit",
    "      - run: node scripts/cli.mjs gate pull-request --entry lint-format",
    "",
  ].join("\n");
  const findings = checkWiring({
    ...base,
    workflows: [{ path: ".github/workflows/check.yml", text }],
  });
  const pnpmQuickLine = 5;
  const npmQuickLine = 6;
  const unitCommandLine = 7;
  assert.deepEqual(
    only(findings, "W-pull-request-entry").map((f) => [f.line, f.field]),
    [
      [pnpmQuickLine, "test:quick"],
      [npmQuickLine, "test:quick"],
      [unitCommandLine, "unit"],
    ]
  );
});

await test("W-pull-request-entry ignores a registry without pull-request entries", () => {
  const findings = checkWiring({
    ...base,
    registry: registry.filter((entry) => entry.id !== "lint-format"),
    workflows: [],
  });
  assert.deepEqual(only(findings, "W-pull-request-entry"), []);
});

await test("formatFinding prints path, line, rule and field on one line", () => {
  assert.equal(
    formatFinding({
      field: "pre-push",
      line: 4,
      message: "entry unit",
      path: "scripts/gates.mjs",
      rule: "W07",
    }),
    "scripts/gates.mjs:4 W07 pre-push entry unit"
  );
});

await test("loadWiring reads hook and workflow files and skips documentation", () => {
  const files = new Map([
    ["/r/scripts/gates.mjs", "registry"],
    ["/r/.husky/pre-push", "hook"],
    ["/r/.github/workflows/check.yml", "workflow"],
  ]);
  /** @type {import("../../scripts/wiring.mjs").WiringIO} */
  const io = {
    existsSync: (path) => path !== "/r/.github/workflows-missing",
    readFileSync: (path) => files.get(path) ?? "",
    readdirSync: (dir) => (dir.endsWith(".husky") ? ["README.md", "pre-push"] : ["check.yml", "notes.txt"]),
  };
  assert.deepEqual(loadWiring("/r", io), {
    hooks: [{ path: ".husky/pre-push", text: "hook" }],
    registryText: "registry",
    workflows: [{ path: ".github/workflows/check.yml", text: "workflow" }],
  });
  const gone = loadWiring("/r", { ...io, existsSync: () => false });
  assert.deepEqual(gone.hooks, []);
  assert.deepEqual(gone.workflows, []);
});

await test("runWiring checks the loaded files and reports W01 when no hook exists", () => {
  /** @type {import("../../scripts/wiring.mjs").WiringIO} */
  const io = {
    existsSync: () => false,
    readFileSync: () => "",
    readdirSync: () => [],
  };
  assert.ok(rulesOf(runWiring("/r", io)).includes("W01"));
});
await test("loadScanned reads the files that could repeat the pin, and CONTRIBUTING.md", () => {
  const files = new Map([
    ["/r/CONTRIBUTING.md", "contributing"],
    ["/r/AGENTS.md", "agents"],
    ["/r/docs/guide.md", "guide"],
    ["/r/scripts/tool.mjs", "tool"],
    ["/r/.github/workflows/check.yml", "workflow"],
  ]);
  /** @type {Record<string, string[]>} */
  const listing = {
    "/r/.github": ["workflows/check.yml"],
    "/r/docs": ["guide.md", "picture.png"],
    "/r/scripts": ["tool.mjs"],
  };
  /** @type {import("../../scripts/wiring.mjs").WiringIO} */
  const io = {
    existsSync: (path) => files.has(path) || path in listing,
    readFileSync: (path) => files.get(path) ?? "",
    readdirSync: (dir) => listing[dir] ?? [],
  };
  assert.deepEqual(loadScanned("/r", io), {
    contributing: "contributing",
    pinFiles: {
      ".github/workflows/check.yml": "workflow",
      "AGENTS.md": "agents",
      "CONTRIBUTING.md": "contributing",
      "docs/guide.md": "guide",
      "scripts/tool.mjs": "tool",
    },
  });
  assert.equal(loadScanned("/r", { ...io, existsSync: () => false }).contributing, "");
});

await test("registry finding lines match literal IDs containing regex characters", () => {
  const ids = ["a.b", "odd[abc", "x*y", "a(b)", "dollar$", String.raw`back\slash`];
  for (const id of ids) {
    const findings = checkWiring({
      hooks: [],
      registry: [{ id, surfaces: ["pre-push"] }],
      registryText: `entry("aXb")\nentry("${id}")`,
      surfaces: ["pre-push"],
      workflows: [],
    });
    const item = findings.find((entry) => entry.rule === "W01");
    assert.ok(item);
    const literalEntryLine = 2;
    assert.equal(item.line, literalEntryLine);
  }
});
