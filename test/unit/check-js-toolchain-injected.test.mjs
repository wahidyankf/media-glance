import assert from "node:assert/strict";
import test from "node:test";
import { inspectToolchain, runToolchain } from "#scripts/check-js-toolchain-local.mjs";

const categories = Object.fromEntries(
  ["correctness", "suspicious", "pedantic", "perf", "style", "restriction", "nursery"].map((name) => [name, "error"])
);
const gate = {
  id: "lint-format",
  run: { argv: () => [{ argv: ["pnpm", "exec", "tsc", "-p", "tsconfig.json"] }] },
  surfaces: ["pull-request"],
};
const typecheckConfig = [
  "gates:",
  "  entries:",
  "    - id: js-typecheck",
  "      command:",
  "        executable: pnpm",
  "        args:",
  "          - { literal: exec }",
  "          - { literal: tsc }",
  "          - { literal: -p }",
  "          - { literal: tsconfig.json }",
  "",
].join("\n");
const base = {
  ".mise.toml":
    'node = "24.24.0"\npnpm = "12.29.0"\n[env]\nNPM_CONFIG_USERCONFIG = "/dev/null"\nNPM_CONFIG_GLOBALCONFIG = "/dev/null/global-config"\n',
  ".oxlintrc.json": JSON.stringify({ categories }),
  "package.json": JSON.stringify({
    devDependencies: { typescript: "7.0.2" },
    packageManager: "pnpm@12.29.0",
    scripts: { lint: "oxlint --type-aware --deny-warnings" },
  }),
  "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
  "pnpm-workspace.yaml": "minimumReleaseAge: 10080\n",
  "repo-config.yml": typecheckConfig,
  "scripts/gates.mjs": "",
  "tsconfig.json": JSON.stringify({
    compilerOptions: { allowJs: true, checkJs: true, noUncheckedIndexedAccess: true, strict: true },
  }),
};

/** @param {Record<string, string>} files
 * @param {unknown} registry
 * @returns {ReturnType<typeof inspectToolchain>}
 */
function inspect(files, registry = [gate]) {
  return inspectToolchain({
    files: Object.keys(files),
    readText(name) {
      return files[name] ?? "";
    },
    registry,
    root: "/synthetic",
  });
}

/** @param {string} command
 * @returns {string}
 */
function workflow(command) {
  return `name: fixture\non: push\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: ${command}\n`;
}

await test("The checker accepts a valid injected toolchain", () => {
  assert.deepEqual(inspect(base).failures, []);
});

await test("The CLI adapter reports success and errors through injected output ports", () => {
  /** @type {string[]} */
  const output = [];
  /** @type {string[]} */
  const errors = [];
  /** @type {Parameters<typeof runToolchain>[0]} */
  const ports = {
    err: (text) => {
      errors.push(text);
    },
    files: Object.keys(base),
    out: (text) => {
      output.push(text);
    },
    readText: (name) => Object.entries(base).find(([key]) => key === name)?.[1] ?? "",
    registry: [gate],
    root: "/synthetic",
  };
  assert.equal(runToolchain(ports), 0);
  assert.ok(output.some((line) => line.includes("tracked files")));
  assert.equal(errors.length, 0);
  assert.equal(runToolchain({ ...ports, files: [] }), 1);
  assert.ok(errors.some((line) => line.includes("pnpm-lock.yaml is not tracked")));
});

await test("The checker reports missing toolchain files through injected input", () => {
  const result = inspect({ "package.json": "{}" }, []);
  assert.ok(result.failures.some((finding) => finding.includes("pnpm-lock.yaml is not tracked")));
});

await test("The checker rejects non-executable and incomplete typecheck entries", () => {
  for (const registry of [
    [],
    [{ ...gate, surfaces: ["scheduled"] }],
    [{ ...gate, run: { argv: () => [{ argv: { toJSON: () => ["pnpm", "exec", "tsc", "--noEmit"] } }] } }],
  ]) {
    assert.ok(inspect(base, registry).failures.some((finding) => finding.includes("js-typecheck")));
  }
});

await test("The checker checks executable workflow install commands", () => {
  const filename = ".github/workflows/fixture.yml";
  for (const command of ["pnpm install", "npm ci", "pnpm install --frozen-lockfile=false"]) {
    assert.ok(
      inspect({ ...base, [filename]: workflow(command) }).failures.some((finding) => finding.startsWith("rule 4:"))
    );
  }
  assert.deepEqual(inspect({ ...base, [filename]: workflow("pnpm install --frozen-lockfile") }).failures, []);
});

await test("The checker requires every strict compiler option and lint category", () => {
  assert.ok(
    inspect({ ...base, "tsconfig.json": JSON.stringify({ compilerOptions: {} }) }).failures.some((finding) =>
      finding.includes("allowJs")
    )
  );
  assert.ok(
    inspect({ ...base, ".oxlintrc.json": JSON.stringify({ categories: {} }) }).failures.some((finding) =>
      finding.includes("category correctness")
    )
  );
});

await test("The checker refuses legacy tools, inconsistent pins and suppression files", () => {
  const packageJson = JSON.stringify({
    devDependencies: { prettier: "1.0.0", typescript: "7.0.2" },
    packageManager: "pnpm@12.29.0",
    scripts: { lint: "oxlint --type-aware --deny-warnings" },
    volta: {},
  });
  const fixture = {
    ...base,
    ".mise.toml": 'node = "24.24.0"\npnpm = "12.28.0"\n',
    ".nvmrc": "24",
    ".prettierignore": "",
    "package-lock.json": "{}",
    "package.json": packageJson,
    "web/eslint-suppressions.json": "{}",
  };
  const failures = inspect(fixture).failures.join("\n");
  for (const fragment of [
    "package-lock.json is tracked",
    "volta field",
    ".nvmrc is tracked",
    "prettier",
    "pins pnpm",
    "baseline file",
    "configures a formatter",
  ]) {
    assert.ok(failures.includes(fragment), fragment);
  }
  assert.ok(inspect({ ...base, ".mise.toml": "node = 24\n" }).failures.some((item) => item.includes("pin node")));
});

await test("The checker refuses noncanonical node installers and images", () => {
  const docker = "Dockerfile";
  for (const command of [
    "RUN apt-get install -y nodejs",
    "RUN mise install node@24.24.0",
    "RUN curl https://nodejs.org/dist/v24.24.0/node-v24.24.0-linux-x64.tar.xz",
  ]) {
    assert.ok(
      inspect({ ...base, [docker]: `FROM debian:stable\n${command}\n` }).failures.some((item) =>
        item.includes("installs Node.js")
      ),
      command
    );
  }
  assert.ok(
    inspect({ ...base, [docker]: "FROM node:24.22.3\n" }).failures.some((item) => item.includes("not the .mise.toml"))
  );
  assert.deepEqual(inspect({ ...base, [docker]: "FROM node:24.24.0\n" }).failures, []);
});

await test("The checker validates scoped exception headings and reasons", () => {
  const categoriesLine = JSON.stringify({ categories }).slice(1, -1);
  /** @param {string} heading
   * @param {string} reason
   * @param {string} scope
   * @returns {string}
   */
  const config = (heading, reason, scope) =>
    `{\n${categoriesLine},\n"overrides": [\n${heading}\n{\n${scope}\n"rules": {\n${reason}\n"example/rule": "off"\n}\n}\n]\n}`;
  assert.deepEqual(
    inspect({ ...base, ".oxlintrc.json": config("// (c) temporary", "// reason", '"files": ["web/example.js"],') })
      .failures,
    []
  );
  /** @type {[string, string, string][]} */
  const cases = [
    ["// (f) invalid", "// reason", '"files": ["web/example.js"],'],
    ["// (c) temporary", "", '"files": ["web/example.js"],'],
    ["", "// reason", ""],
    ["// (c) temporary", "// reason", ""],
  ];
  for (const [heading, reason, scope] of cases) {
    assert.ok(
      inspect({ ...base, ".oxlintrc.json": config(heading, reason, scope) }).failures.some((item) =>
        item.startsWith("rule 13:")
      )
    );
  }
});

await test("The checker rejects unsafe source directives and malformed workflow YAML", () => {
  const directive = ["eslint", "disable", "line"].join("-");
  const badSource = { ...base, "web/test.js": `// ${directive} no-alert\n` };
  assert.ok(inspect(badSource).failures.some((item) => item.includes("disable directive")));
  assert.ok(
    inspect({ ...base, ".github/workflows/invalid.yml": "jobs: [broken\n" }).failures.some((item) =>
      item.includes("invalid YAML")
    )
  );
  const nodeWorkflow =
    "jobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/setup-node@v4\n        with:\n          node-version: 24\n";
  assert.ok(
    inspect({ ...base, ".github/workflows/test.yml": nodeWorkflow }).failures.some((item) =>
      item.includes("Node.js version outside mise")
    )
  );
});

await test("The checker rejects malformed registry builders and long version pins", () => {
  for (const registry of [{}, [{ ...gate, run: { argv: () => null } }], [null]]) {
    assert.ok(inspect(base, registry).failures.some((item) => item.includes("js-typecheck")));
  }
  const overlong = 121;
  assert.ok(
    inspect({ ...base, ".mise.toml": `${base[".mise.toml"]}# ${"x".repeat(overlong)}\n` }).failures.some((item) =>
      item.includes("runs past")
    )
  );
});

await test("The checker handles prefixed, commented, and chained workflow commands", () => {
  const filename = ".github/workflows/prefixed.yml";
  for (const command of [
    "pnpm --filter app install",
    "env CI=1 pnpm install",
    "pnpm install --frozen-lockfile && pnpm install",
  ]) {
    const contents = `jobs:\n  test:\n    steps:\n      - run: |\n          # ignored\n          ${command}\n`;
    assert.ok(inspect({ ...base, [filename]: contents }).failures.some((item) => item.startsWith("rule 4:")));
  }
});

await test("The checker requires direct, single-line reasons for off rules", () => {
  const categoriesLine = JSON.stringify({ categories }).slice(1, -1);
  /** @type {[string, string][]} */
  const cases = [
    ['// (a) reason\n{\n"files": ["a"],\n"rules": {\n"example/rule": "off"\n}\n}', "no one-line reason"],
    [
      '// (a) reason\n{\n"files": ["a"],\n"rules": {\n// first\n// second\n"example/rule": "off"\n}\n}',
      "reason that runs past one line",
    ],
    ['// (c) reason\n{\n"rules": {\n// scoped rule\n"example/rule": "off"\n}\n}', "outside a scoped override"],
  ];
  for (const [details, expected] of cases) {
    const config = `{\n${categoriesLine},\n"overrides": [\n${details}\n]\n}`;
    assert.ok(
      inspect({ ...base, ".oxlintrc.json": config }).failures.some((item) => item.includes(expected)),
      expected
    );
  }
});

await test("The checker rejects off rules with an interrupted or absent heading", () => {
  const categoriesLine = JSON.stringify({ categories }).slice(1, -1);
  for (const config of [
    `"example/rule": "off"\n${categoriesLine}`,
    `{\n${categoriesLine},\n"unrelated": true,\n"example/rule": "off"\n}`,
  ]) {
    assert.ok(
      inspect({ ...base, ".oxlintrc.json": config }).failures.some((item) => item.includes("no class heading"))
    );
  }
});

await test("The checker accepts a reusable workflow without steps", () => {
  const contents = "jobs:\n  call:\n    uses: example/reusable.yml\n";
  assert.deepEqual(inspect({ ...base, ".github/workflows/call.yml": contents }).failures, []);
});

await test("The checker requires the typecheck step and the repo-config entry to run tsc -p tsconfig.json", () => {
  const bareStep = [{ ...gate, run: { argv: () => [{ argv: ["pnpm", "exec", "tsc", "--noEmit"] }] } }];
  assert.ok(inspect(base, bareStep).failures.some((finding) => finding.includes("js-typecheck")));
  const withoutConfig = Object.fromEntries(Object.entries(base).filter(([name]) => name !== "repo-config.yml"));
  for (const files of [
    withoutConfig,
    { ...base, "repo-config.yml": typecheckConfig.replace("literal: tsconfig.json", "literal: other.json") },
    { ...base, "repo-config.yml": typecheckConfig.replace("id: js-typecheck", "id: js-lint") },
    { ...base, "repo-config.yml": typecheckConfig.replace("executable: pnpm", "executable: npx") },
    { ...base, "repo-config.yml": "gates: [" },
    { ...base, "repo-config.yml": "gates: {}\n" },
  ]) {
    assert.ok(inspect(files).failures.some((finding) => finding.includes("js-typecheck")));
  }
  assert.deepEqual(inspect(base).failures, []);
});

/**
 * @param {string[]} lines - The [env] lines of a .mise.toml.
 * @returns {string} A .mise.toml with a node and pnpm pin and those lines.
 */
function miseWithEnv(lines) {
  return `node = "24.24.0"\npnpm = "12.29.0"\n[env]\n${lines.join("\n")}\n`;
}

await test("The checker requires npm's user and global config to load from distinct inert paths", () => {
  for (const lines of [
    ['NPM_CONFIG_USERCONFIG = "/dev/null"', 'NPM_CONFIG_GLOBALCONFIG = "/dev/null"'],
    ['NPM_CONFIG_USERCONFIG = "/dev/null"'],
    ['NPM_CONFIG_USERCONFIG = "/dev/null"', 'NPM_CONFIG_GLOBALCONFIG = "/tmp/global"'],
  ]) {
    assert.ok(
      inspect({ ...base, ".mise.toml": miseWithEnv(lines) }).failures.some((finding) => finding.startsWith("rule 6:"))
    );
  }
  assert.deepEqual(inspect(base).failures, []);
});
