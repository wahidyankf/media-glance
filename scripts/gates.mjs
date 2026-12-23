// The gate registry: the one declaration every hook, workflow, and test target
// dispatches through (contract C1). An entry names the surfaces it runs on and
// an argv builder that returns its steps in order. A step is one of:
//   { argv, env?, captureAs?, mustBeSilent? }  a command, run in the repository root
//   { ensure } or { remove }                   a directory made, or a path cleared
//   { coverage: "go" | "lua" | "js" }          that runtime's 99% floor
import path from "node:path";
import { jsCoverageExcludes } from "./coverage.mjs";
import { goToolchain } from "./tools.mjs";

export const surfaces = ["pre-commit", "commit-msg", "pre-push", "pull-request", "scheduled"];

// The entry IDs each local surface may hold (contract C6). A local surface never
// holds an entry outside its list; the wiring check enforces it (rule W07).
export const localAllowed = {
  "commit-msg": ["commit-message"],
  "pre-commit": ["format-staged", "staged-environment"],
  "pre-push": ["leak-scan"],
};

// Runner subcommands that run a fixed, ordered list of entries. Each one backs
// one package.json test target, with no alias and no no-op (contract C14).
export const targets = {
  "test-behaviour-coverage": ["behaviour-coverage"],
  "test-e2e": ["e2e"],
  "test-integration": ["integration-go", "integration-lua", "integration-js", "harness-tests"],
  "test-quick": [
    "lint-format",
    "unit-go",
    "unit-lua",
    "unit-js",
    "behaviour-coverage",
    "repo-config",
    "word-budget",
    "harness-adapters",
    "remote-dispatch-refusal",
  ],
};

// Every shell file the repository ships, checked by bash -n, shellcheck, and
// shfmt, and rewritten by shfmt -w in the verify-clean entry.
export const shellFiles = [
  ".husky/pre-push",
  ".husky/pre-commit",
  ".husky/commit-msg",
  ".husky/post-merge",
  ".husky/post-checkout",
  "scripts/agent-policy-hook.sh",
  "scripts/check-tracked-paths.sh",
  "scripts/check-tracked-paths.test.sh",
  "scripts/generate-local-adapters.sh",
  "scripts/generate-local-adapters.test.sh",
  "scripts/pi-agent-policy.test.sh",
  "scripts/check-remote-dispatch-refusal.sh",
  "scripts/check-remote-dispatch-refusal.test.sh",
  "scripts/public-safety/check.sh",
  "scripts/public-safety/outbound-preflight.sh",
  ".muse/hooks/run-policy-hook.sh",
  ".muse/hooks/run-policy-hook.test.sh",
];

// The published scanner is a byte-identical copy; its README gates it at warning severity.
const publicSafetyFiles = ["scripts/public-safety/check.sh", "scripts/public-safety/outbound-preflight.sh"];
const scanner = "scripts/public-safety/check.sh";
const goEnv = { GOTOOLCHAIN: goToolchain };
// The unit run only reads the module cache that its download step filled. With the proxy off, a module that is
// missing fails the run loudly instead of reaching the network from inside the denial.
const goUnitEnv = { ...goEnv, GOFLAGS: "-mod=readonly", GOPROXY: "off" };
/** @typedef {{base: string, head: string}} GateRange */
/**
 * @typedef {{root: string, execPath: string, base?: string, head?: string, messageFile?: string,
 *   ranges: GateRange[], networkDenial: () => string[], inventory: (directory: string, suffix: RegExp) => string[],
 *   captured: Record<string, string>, start?: number}} GateContext
 */
/** @typedef {Record<string, string | undefined>} GateEnv */
/** @typedef {{env?: GateEnv | ((context: GateContext) => GateEnv), captureAs?: string, mustBeSilent?: boolean}} CommandOptions */
/** @typedef {CommandOptions & {argv: string[], ensure?: never, remove?: never, coverage?: never}} GateCommandStep */
/** @typedef {{argv?: never, ensure: string, remove?: never, coverage?: never} | {argv?: never, ensure?: never, remove: string, coverage?: never} | {argv?: never, ensure?: never, remove?: never, coverage: "go" | "lua" | "js"} | GateCommandStep} GateStep */
/**
 * @param {string[]} argv
 * @param {CommandOptions} [extra]
 * @returns {GateCommandStep}
 */
const cmd = (argv, extra = {}) => ({ argv, ...extra });
/**
 * @param {string} id
 * @param {string[]} entrySurfaces
 * @param {string} scope
 * @param {string} group
 * @param {(context: GateContext) => GateStep[]} argv
 * @returns {{group: string, id: string, run: {argv: (context: GateContext) => GateStep[]}, scope: string, surfaces: string[]}}
 */
const entry = (id, entrySurfaces, scope, group, argv) => ({
  group,
  id,
  run: { argv },
  scope,
  surfaces: entrySurfaces,
});

// The public-safety scanner reads its surface from the environment. An unset
// variable is removed, so a tree scan never inherits a range from the caller.
/**
 * @param {string} surface
 * @param {{base?: string, head?: string}} [range]
 * @returns {GateEnv}
 */
function scan(surface, range = {}) {
  return {
    PUBLIC_SAFETY_BASE: range.base,
    PUBLIC_SAFETY_HEAD: range.head,
    PUBLIC_SAFETY_MESSAGE: undefined,
    RHINO_GATE_SURFACE: surface,
  };
}

/**
 * @param {string | undefined} value
 * @param {string} flag
 * @returns {string}
 */
function requireValue(value, flag) {
  if (value === undefined || value === "") {
    throw new Error(`${flag} is required by this entry`);
  }
  return value;
}

export const registry = [
  entry("format-staged", ["pre-commit"], "staged-files", "format", () => [cmd(["pnpm", "exec", "lint-staged"])]),
  entry("commit-message", ["commit-msg"], "message", "message", (ctx) => [
    cmd(["pnpm", "exec", "commitlint", "--edit", requireValue(ctx.messageFile, "--message-file")]),
  ]),
  entry("leak-scan", ["pre-push"], "range", "leak", (ctx) =>
    ctx.ranges.map((range) => cmd([scanner], { env: scan("pre-push", range) }))
  ),
  entry("lint-format", ["pull-request"], "global", "lint", (ctx) => [
    cmd([ctx.execPath, "scripts/cli.mjs", "vendor"]),
    cmd(["pnpm", "exec", "oxlint", "-c", ".oxlintrc.json", "--deny-warnings", "--type-aware", "."]),
    cmd(["pnpm", "exec", "oxfmt", "--check", "."]),
    cmd(["pnpm", "exec", "tsc", "-p", "tsconfig.json"]),
    cmd(["pnpm", "audit", "--audit-level", "low"]),
    cmd([ctx.execPath, "scripts/check-js-toolchain.mjs"]),
    cmd([ctx.execPath, "scripts/check-js-toolchain-local.mjs"]),
    ...[...ctx.inventory("web", /\.js$/u), ...ctx.inventory("scripts", /\.mjs$/u)].map((file) =>
      cmd([ctx.execPath, "--check", file])
    ),
    cmd([ctx.execPath, "scripts/cli.mjs", "hermetic-scan"]),
    cmd(["go", "vet", "./..."], { env: goEnv }),
    cmd([path.join(ctx.root, ".deps/bin/golangci-lint"), "run"], { env: goEnv }),
    cmd(
      [
        path.join(ctx.root, ".deps/bin/nilaway"),
        "-include-pkgs=github.com/wahidyankf/media-glance",
        "-tags=integration,e2e",
        "./...",
      ],
      { env: goEnv }
    ),
    cmd([ctx.execPath, "scripts/cli.mjs", "vulncheck"]),
    cmd(["gofmt", "-l", "."], { mustBeSilent: true }),
    cmd([path.join(ctx.root, ".deps/bin/stylua"), "--check", "lua", "test/lua"]),
    { ensure: ".coverage" },
    cmd(["nvim", "--headless", "-u", "NONE", "-c", "lua io.write(vim.env.VIMRUNTIME)", "-c", "qa"], {
      captureAs: "VIMRUNTIME",
    }),
    cmd(
      [
        path.join(ctx.root, ".deps/lua-language-server/bin/lua-language-server"),
        "--check=.",
        "--configpath=.luarc.json",
        "--checklevel=Warning",
        "--logpath=.coverage/luals",
      ],
      {
        env: (live) => ({ VIMRUNTIME: live.captured.VIMRUNTIME }),
      }
    ),
    cmd(["bash", ".muse/hooks/run-policy-hook.test.sh"]),
    cmd(["bash", "-n", ...shellFiles]),
    cmd(["shellcheck", ...shellFiles.filter((file) => !publicSafetyFiles.includes(file))]),
    cmd(["shellcheck", "--severity=warning", ...publicSafetyFiles]),
    cmd(["shfmt", "-d", ...shellFiles]),
  ]),
  entry("staged-environment", ["pre-commit", "pull-request"], "global", "leak", () => [
    cmd(["bash", "scripts/check-tracked-paths.sh"]),
  ]),
  entry("unit-go", ["pull-request"], "affected", "unit", (ctx) => [
    cmd([ctx.execPath, "scripts/cli.mjs", "vendor"]),
    { ensure: ".coverage" },
    { remove: ".coverage/go.out" },
    // Downloading modules installs dependencies, so it runs outside the denial; the denied run only reads the cache.
    cmd(["go", "mod", "download"], { env: goEnv }),
    cmd(
      [
        ...ctx.networkDenial(),
        "go",
        "test",
        "-count=1",
        "-p=2",
        "-parallel=2",
        "-coverpkg=.,./internal/...,./web",
        "-coverprofile=.coverage/go.out",
        ".",
        "./internal/...",
        "./web",
      ],
      { env: goUnitEnv }
    ),
    { coverage: "go" },
  ]),
  entry("unit-lua", ["pull-request"], "affected", "unit", (ctx) => [
    { ensure: ".coverage" },
    { remove: ".coverage/lua.json" },
    cmd([...ctx.networkDenial(), "nvim", "--headless", "-u", "NONE", "-l", "test/lua/unit.lua"]),
    { coverage: "lua" },
  ]),
  entry("unit-js", ["pull-request"], "affected", "unit", (ctx) => [
    cmd([ctx.execPath, "scripts/cli.mjs", "vendor"]),
    { ensure: ".coverage" },
    { remove: ".coverage/js" },
    cmd([
      ...ctx.networkDenial(),
      "pnpm",
      "exec",
      "c8",
      "--all",
      "--include=web/*.js",
      "--include=scripts/*.mjs",
      "--include=.pi/extensions/**",
      "--include=.opencode/plugins/**",
      "--exclude=web/vendor/**",
      ...jsCoverageExcludes.map((pattern) => `--exclude=${pattern}`),
      "--reports-dir=.coverage/js",
      "--reporter=json-summary",
      "--reporter=text",
      "node",
      "--test",
      "--test-concurrency=2",
      "test/unit/*.test.mjs",
    ]),
    { coverage: "js" },
  ]),
  entry("behaviour-coverage", ["pull-request"], "global", "behaviour", () => [
    cmd(["./rhino", "behaviour", "coverage", "validate"]),
  ]),
  entry("repo-config", ["pull-request"], "global", "lint", () => [cmd(["./rhino", "repo-config", "validate"])]),
  entry("word-budget", ["pull-request"], "global", "lint", () => [
    cmd(["./rhino", "governance", "word-budget", "validate"]),
  ]),
  entry("harness-adapters", ["pull-request"], "global", "lint", () => [
    cmd(["./rhino", "harness", "adapters", "validate"]),
  ]),
  entry("remote-dispatch-refusal", ["pull-request"], "global", "lint", () => [
    cmd(["bash", "scripts/check-remote-dispatch-refusal.sh"]),
  ]),
  entry("harness-tests", ["pull-request"], "global", "integration", () =>
    [
      "scripts/check-tracked-paths.test.sh",
      "scripts/generate-local-adapters.test.sh",
      "scripts/pi-agent-policy.test.sh",
      "scripts/check-remote-dispatch-refusal.test.sh",
    ].map((script) => cmd(["bash", script]))
  ),
  entry("checker-integration", ["pull-request"], "global", "integration", (ctx) => [
    cmd([ctx.execPath, "--test", "scripts/check-js-toolchain.test.mjs"]),
  ]),
  entry("integration-go", ["pull-request"], "affected", "integration", (ctx) => [
    cmd([ctx.execPath, "scripts/cli.mjs", "vendor"]),
    cmd(["go", "test", "-count=1", "-parallel=2", "-race", "-tags=integration", "./..."], {
      env: goEnv,
    }),
  ]),
  entry("integration-lua", ["pull-request"], "affected", "integration", (ctx) => [
    cmd([ctx.execPath, "scripts/cli.mjs", "build"]),
    cmd(["nvim", "--headless", "-u", "NONE", "-l", "test/lua/integration.lua"]),
  ]),
  entry("integration-js", ["pull-request"], "affected", "integration", (ctx) => [
    cmd([ctx.execPath, "scripts/cli.mjs", "build"]),
    cmd([ctx.execPath, "--test", "--test-concurrency=2", "test/integration/*.test.mjs"]),
    cmd(["pnpm", "exec", "playwright", "test", "--workers=1"], {
      env: {
        PLAYWRIGHT_BROWSERS_PATH: path.join(ctx.root, ".deps/playwright"),
        PLAYWRIGHT_SKIP_BROWSER_GC: "1",
      },
    }),
  ]),
  entry("commit-messages", ["pull-request"], "range", "message", (ctx) => [
    cmd([
      "pnpm",
      "exec",
      "commitlint",
      "--from",
      requireValue(ctx.base, "--base"),
      "--to",
      requireValue(ctx.head, "--head"),
    ]),
  ]),
  entry("leak-scan-range", ["pull-request"], "global", "leak", (ctx) => {
    const range = {
      base: requireValue(ctx.base, "--base"),
      head: requireValue(ctx.head, "--head"),
    };
    return [cmd([scanner], { env: scan("pull-request") }), cmd([scanner], { env: scan("pull-request", range) })];
  }),
  entry("verify-clean", ["pull-request"], "global", "format", (ctx) => [
    cmd(["pnpm", "exec", "oxfmt", "."]),
    cmd(["gofmt", "-w", "."]),
    cmd(["go", "mod", "edit", "-fmt"], { env: goEnv }),
    cmd([path.join(ctx.root, ".deps/bin/stylua"), "lua", "test/lua"]),
    cmd(["shfmt", "-w", ...shellFiles]),
    cmd(["git", "diff", "--exit-code"]),
  ]),
  entry("wiring", ["pull-request"], "global", "wiring", (ctx) => [cmd([ctx.execPath, "scripts/cli.mjs", "wiring"])]),
  entry("e2e", ["scheduled"], "global", "e2e", () => [
    cmd(["nvim", "--headless", "-u", "NONE", "-l", "test/lua/e2e.lua"]),
  ]),
];
