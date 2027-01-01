import assert from "node:assert/strict";
import test from "node:test";
import { localAllowed, registry, shellFiles, surfaces, targets } from "#scripts/gates.mjs";
import { checkWiring, inventoryFindings } from "#scripts/wiring.mjs";

/**
 * @param {import("../../scripts/gates.mjs").GateStep} step
 * @returns {step is import("../../scripts/gates.mjs").GateCommandStep}
 */
function isCommand(step) {
  return step.argv !== undefined;
}

/**
 * @param {import("../../scripts/gates.mjs").GateStep | undefined} step
 * @returns {import("../../scripts/gates.mjs").GateCommandStep}
 */
function requireCommand(step) {
  assert.ok(step);
  assert.ok(isCommand(step));
  return step;
}

/**
 * @param {import("../../scripts/gates.mjs").GateStep | undefined} step
 * @returns {import("../../scripts/gates.mjs").GateEnv}
 */
function environment(step) {
  const { env } = requireCommand(step);
  assert.ok(env);
  assert.ok(typeof env !== "function");
  return env;
}

const SHA_HEX_LENGTH = 40;
const SHA_A = "a".repeat(SHA_HEX_LENGTH);
const SHA_B = "b".repeat(SHA_HEX_LENGTH);
const ctx = (extra = {}) => ({
  base: SHA_A,
  captured: { VIMRUNTIME: "/rt" },
  execPath: "/node",
  head: SHA_B,
  inventory: () => ["web/app.js"],
  messageFile: "/repo/.git/MSG",
  networkDenial: () => [],
  ranges: [{ base: SHA_A, head: SHA_B }],
  root: "/repo",
  ...extra,
});

await test("every entry has a unique ID, declared surfaces, and an argv builder", () => {
  const ids = registry.map((item) => item.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const item of registry) {
    assert.ok(item.surfaces.length > 0, item.id);
    for (const surface of item.surfaces) {
      assert.ok(surfaces.includes(surface), item.id);
    }
    assert.equal(typeof item.run.argv, "function", item.id);
  }
});

await test("every target names registry entries, and every local entry is allowed on its surface", () => {
  for (const ids of Object.values(targets)) {
    for (const id of ids) {
      assert.ok(
        registry.some((item) => item.id === id),
        id
      );
    }
  }
  for (const [surface, ids] of Object.entries(localAllowed)) {
    for (const id of ids) {
      const item = registry.find((candidate) => candidate.id === id);
      assert.ok(item);
      assert.ok(item.surfaces.includes(surface), `${id} on ${surface}`);
    }
  }
  assert.deepEqual(
    checkWiring({ hooks: [], workflows: [] }).filter((f) => f.rule === "W07"),
    []
  );
});

await test("every entry builds steps that are commands, directories, or runtime coverage", () => {
  for (const item of registry) {
    for (const step of item.run.argv(ctx())) {
      const kinds = [step.argv, step.ensure, step.remove, step.coverage].filter((value) => value !== undefined);
      assert.equal(kinds.length, 1, `${item.id} step`);
      if (step.argv) {
        assert.ok(step.argv.length > 0, item.id);
        for (const part of step.argv) {
          assert.equal(typeof part, "string", item.id);
        }
      }
    }
  }
});

await test("the leak scanner runs once per pushed range with its surface set", () => {
  const leak = registry.find((item) => item.id === "leak-scan");
  assert.ok(leak);
  const steps = leak.run.argv(ctx());
  assert.equal(steps.length, 1);
  assert.equal(environment(steps[0]).RHINO_GATE_SURFACE, "pre-push");
  assert.deepEqual(leak.run.argv(ctx({ ranges: [] })), []);
});

await test("the message entries demand their inputs and the Lua language server gets the captured runtime", () => {
  const message = registry.find((item) => item.id === "commit-message");
  assert.ok(message);
  assert.throws(() => message.run.argv(ctx({ messageFile: undefined })), /--message-file is required/u);
  const format = registry.find((item) => item.id === "lint-format");
  assert.ok(format);
  const steps = format.run.argv(ctx());
  const server = steps.find((step) => step.argv && step.argv[0]?.endsWith("lua-language-server"));
  const serverEnv = requireCommand(server).env;
  assert.ok(typeof serverEnv === "function");
  assert.equal(serverEnv(ctx()).VIMRUNTIME, "/rt");
  assert.ok(steps.some((step) => step.argv && step.argv.includes("gofmt") && step.mustBeSilent));
  assert.ok(shellFiles.includes("scripts/public-safety/check.sh"));
});

await test("the pull-request range entries demand a base and a head", () => {
  const messages = registry.find((item) => item.id === "commit-messages");
  assert.ok(messages);
  assert.throws(() => messages.run.argv(ctx({ base: undefined })), /--base is required/u);
  const range = registry.find((item) => item.id === "leak-scan-range");
  assert.ok(range);
  assert.throws(() => range.run.argv(ctx({ head: undefined })), /--head is required/u);
  const expectedRangeSteps = 2;
  assert.equal(range.run.argv(ctx()).length, expectedRangeSteps);
});

await test("the lint gate runs strict oxlint, oxfmt and the hermetic scan", () => {
  const item = registry.find((entry) => entry.id === "lint-format");
  assert.ok(item);
  const commands = item.run
    .argv(ctx())
    .filter((step) => isCommand(step))
    .map((step) => step.argv.join(" "));
  assert.equal(commands[0], "/node scripts/cli.mjs vendor");
  assert.ok(commands.includes("/node scripts/cli.mjs hermetic-scan"));
  assert.ok(commands.includes("pnpm exec oxlint -c .oxlintrc.json --deny-warnings --type-aware ."));
  assert.ok(commands.includes("pnpm exec oxfmt --check ."));
  assert.ok(commands.includes("pnpm exec tsc -p tsconfig.json"));
  assert.ok(commands.includes("pnpm audit --audit-level low"));
  assert.ok(commands.includes("/node scripts/check-js-toolchain.mjs"));
  assert.ok(commands.includes("/node scripts/check-js-toolchain-local.mjs"));
  assert.ok(!commands.some((command) => command.includes("check-js-toolchain.test.mjs")));
});

await test("checker integration runs globally outside the fast gate", () => {
  const item = registry.find((entry) => entry.id === "checker-integration");
  assert.ok(item);
  assert.equal(item.scope, "global");
  assert.equal(item.group, "integration");
  assert.deepEqual(item.surfaces, ["pull-request"]);
  assert.deepEqual(
    item.run.argv(ctx()).map((step) => step.argv),
    [["/node", "--test", "scripts/check-js-toolchain.test.mjs"]]
  );
  assert.ok(!targets["test-quick"].includes("checker-integration"));
});

await test("unit-lua and unit-js run their one test command under the network denial the host gives them", () => {
  const denial = ["unshare", "-rn", "--"];
  for (const id of ["unit-lua", "unit-js"]) {
    const item = registry.find((entry) => entry.id === id);
    assert.ok(item);
    const commands = item.run
      .argv(ctx({ networkDenial: () => denial }))
      .filter((step) => isCommand(step))
      .map((step) => step.argv)
      .filter((argv) => argv.join(" ") !== "/node scripts/cli.mjs vendor");
    assert.equal(commands.length, 1, id);
    assert.ok(commands[0]);
    assert.deepEqual(commands[0].slice(0, denial.length), denial, id);
  }
});

await test("unit-go downloads its modules before the denied run, and the denied run cannot look them up", () => {
  const denial = ["unshare", "-rn", "--"];
  const item = registry.find((entry) => entry.id === "unit-go");
  assert.ok(item);
  const steps = item.run.argv(ctx({ networkDenial: () => denial })).filter((step) => isCommand(step));
  const denied = steps.filter((step) => step.argv.slice(0, denial.length).join(" ") === denial.join(" "));
  assert.equal(denied.length, 1);
  assert.equal(steps.at(-1), denied[0], "the denied run is the last command");
  assert.equal(requireCommand(denied[0]).argv[denial.length], "go");
  assert.equal(environment(denied[0]).GOPROXY, "off");
  assert.equal(environment(denied[0]).GOFLAGS, "-mod=readonly");
  const download = steps.findIndex((step) => step.argv.join(" ") === "go mod download");
  assert.ok(download > 0, "the module download is a step of its own");
  assert.ok(download < steps.indexOf(requireCommand(denied[0])), "the download precedes the denied run");
  assert.equal(environment(steps[download]).GOTOOLCHAIN, "go1.26.12");
  assert.equal(environment(steps[download]).GOPROXY, undefined);
  const plain = item.run.argv(ctx()).findLast((step) => isCommand(step));
  assert.equal(environment(plain).GOPROXY, "off");
});

await test("each entry whose tests or compilation import web/vendor generates it first, from node_modules", () => {
  for (const id of ["unit-go", "unit-js", "integration-go"]) {
    const item = registry.find((entry) => entry.id === id);
    assert.ok(item);
    assert.deepEqual(item.run.argv(ctx())[0], { argv: ["/node", "scripts/cli.mjs", "vendor"] }, id);
  }
});

await test("each entry that runs the built binary builds it first, so web/vendor is embedded", () => {
  for (const id of ["integration-lua", "integration-js"]) {
    const item = registry.find((entry) => entry.id === id);
    assert.ok(item);
    assert.deepEqual(item.run.argv(ctx())[0], { argv: ["/node", "scripts/cli.mjs", "build"] }, id);
  }
});

await test("a host without a denial runs each unit command unchanged", () => {
  const item = registry.find((entry) => entry.id === "unit-lua");
  assert.ok(item);
  const commands = item.run
    .argv(ctx())
    .filter((step) => isCommand(step))
    .map((step) => step.argv);
  assert.equal(commands[0]?.[0], "nvim");
});

await test("the e2e entry runs the real installer test under nvim and no browser", () => {
  const item = registry.find((entry) => entry.id === "e2e");
  assert.ok(item);
  const commands = item.run
    .argv(ctx())
    .filter((step) => isCommand(step))
    .map((step) => step.argv);
  assert.deepEqual(commands, [["nvim", "--headless", "-u", "NONE", "-l", "test/lua/e2e.lua"]]);
});

await test("integration-js builds the binary, runs the Node integration tests, then every browser journey", () => {
  const item = registry.find((entry) => entry.id === "integration-js");
  assert.ok(item);
  const all = item.run.argv(ctx()).filter((step) => isCommand(step));
  const expectedIntegrationSteps = 3;
  assert.equal(all.length, expectedIntegrationSteps);
  assert.deepEqual(requireCommand(all[0]).argv.slice(1), ["scripts/cli.mjs", "build"]);
  const commands = all.slice(1);
  assert.deepEqual(requireCommand(commands[0]).argv.slice(1), [
    "--test",
    "--test-concurrency=2",
    "test/integration/*.test.mjs",
  ]);
  assert.deepEqual(requireCommand(commands[1]).argv, ["pnpm", "exec", "playwright", "test", "--workers=1"]);
  assert.equal(environment(commands[1]).PLAYWRIGHT_BROWSERS_PATH, "/repo/.deps/playwright");
});
await test("the lint gate runs golangci-lint from the project tool directory", () => {
  const item = registry.find((entry) => entry.id === "lint-format");
  assert.ok(item);
  const commands = item.run
    .argv(ctx())
    .filter((step) => isCommand(step))
    .map((step) => step.argv.join(" "));
  assert.ok(commands.includes("/repo/.deps/bin/golangci-lint run"));
});

await test("the lint gate runs NilAway over the module and its integration tests, and the vulnerability check", () => {
  const item = registry.find((entry) => entry.id === "lint-format");
  assert.ok(item);
  const steps = item.run.argv(ctx()).filter((step) => isCommand(step));
  const nilaway = steps.find((step) => step.argv[0] === "/repo/.deps/bin/nilaway");
  assert.ok(nilaway);
  assert.deepEqual(nilaway.argv.slice(1), [
    "-include-pkgs=github.com/wahidyankf/media-glance",
    "-tags=integration,e2e",
    "./...",
  ]);
  assert.equal(environment(nilaway).GOTOOLCHAIN, "go1.26.12");
  assert.ok(steps.some((step) => step.argv.slice(1).join(" ") === "scripts/cli.mjs vulncheck"));
});

await test("the gate inventory names a missing entry, an extra row, and a wrong surface in injected text", () => {
  const injected = [
    "## Gate inventory",
    "",
    "| Entry | Surfaces | What it checks | Target or command |",
    "| --- | --- | --- | --- |",
    "| `ghost` | pre-push | Nothing real | none |",
    "| `leak-scan` | pull-request | Wrong surface | none |",
    "",
    "## Next",
  ].join("\n");
  const [template] = registry;
  assert.ok(template);
  const findings = inventoryFindings(injected, [
    { ...template, id: "leak-scan", surfaces: ["pre-push"] },
    { ...template, id: "wiring", surfaces: ["pull-request"] },
  ]);
  assert.deepEqual(
    findings.map((finding) => `${finding.line} ${finding.rule} ${finding.field}`),
    ["6 W-inventory leak-scan", "1 W-inventory wiring", "5 W-inventory ghost"]
  );
});

await test("a gate inventory with one row per registry entry in its surfaces has no finding", () => {
  const rows = registry.map((entry) => `| \`${entry.id}\` | ${entry.surfaces.join(", ")} | Checks it | target |`);
  const injected = [
    "## Gate inventory",
    "",
    "| Entry | Surfaces | What it checks | Target or command |",
    "| --- | --- | --- | --- |",
    ...rows,
    "",
  ].join("\n");
  assert.deepEqual(inventoryFindings(injected), []);
  assert.equal(inventoryFindings(injected.replace("## Gate inventory", "## Elsewhere")).length, registry.length);
});

/**
 * @param {string} id
 * @returns {string[] | undefined}
 */
const commandsOf = (id) =>
  registry
    .find((item) => item.id === id)
    ?.run.argv(ctx())
    .filter((step) => isCommand(step))
    .map((step) => step.argv.join(" "));

await test("the staged-path guard runs before a commit, after formatting, and on pull requests", () => {
  const guard = registry.find((item) => item.id === "staged-environment");
  assert.ok(guard);
  assert.deepEqual(guard.surfaces, ["pre-commit", "pull-request"]);
  assert.deepEqual(commandsOf("staged-environment"), ["bash scripts/check-tracked-paths.sh"]);
  assert.deepEqual(localAllowed["pre-commit"], ["format-staged", "staged-environment"]);
  const preCommit = registry.filter((item) => item.surfaces.includes("pre-commit")).map((item) => item.id);
  assert.deepEqual(preCommit, ["format-staged", "staged-environment"]);
});

await test("each repository check is a pull-request entry with its own command", () => {
  const expected = {
    "protected-paths-tests": [
      "bash scripts/check-tracked-paths.test.sh",
      "bash scripts/protected-paths-ignore.test.sh",
    ],
    "repo-config": ["./rhino repo-config validate"],
    "word-budget": ["./rhino governance word-budget validate"],
  };
  for (const [id, commands] of Object.entries(expected)) {
    assert.deepEqual(commandsOf(id), commands, id);
    const item = registry.find((candidate) => candidate.id === id);
    assert.ok(item);
    assert.deepEqual(item.surfaces, ["pull-request"], id);
  }
  for (const id of ["repo-config", "word-budget"]) {
    assert.ok(targets["test-quick"].includes(id), id);
  }
  const protectedPaths = registry.find((item) => item.id === "protected-paths-tests");
  assert.ok(protectedPaths);
  assert.equal(protectedPaths.scope, "global");
  assert.equal(protectedPaths.group, "integration");
  assert.ok(targets["test-integration"].includes("protected-paths-tests"));
});

await test("the shell checks cover every shell file the repository ships outside the plugin", () => {
  assert.deepEqual(shellFiles, [
    ".husky/pre-push",
    ".husky/pre-commit",
    ".husky/commit-msg",
    "scripts/check-tracked-paths.sh",
    "scripts/check-tracked-paths.test.sh",
    "scripts/protected-paths-ignore.test.sh",
    "scripts/public-safety/check.sh",
    "scripts/public-safety/outbound-preflight.sh",
  ]);
});

await test("unit-js measures every authored JavaScript source and nothing is left out of it", () => {
  const argv = commandsOf("unit-js")?.at(-1)?.split(" ") ?? [];
  assert.deepEqual(
    argv.filter((part) => part.startsWith("--include=")),
    ["--include=web/*.js", "--include=scripts/*.mjs"]
  );
  assert.deepEqual(
    argv.filter((part) => part.startsWith("--exclude=")),
    ["--exclude=web/vendor/**", "--exclude=scripts/*.test.mjs", "--exclude=scripts/check-js-toolchain.mjs"]
  );
});
