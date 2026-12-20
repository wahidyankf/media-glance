import path from "node:path";
import { checked } from "./command.mjs";
import { checkCoverage } from "./coverage.mjs";
import { registry, surfaces, targets } from "./gates.mjs";

/**
 * @typedef {{root: string, execPath: string, env: NodeJS.ProcessEnv, now: () => number,
 *   run: NonNullable<Parameters<typeof checked>[3]>, io: Parameters<typeof checkCoverage>[2] & {
 *     mkdirSync: (path: string, options: {recursive: boolean}) => unknown,
 *     rmSync: (path: string, options: {recursive: boolean, force: boolean}) => unknown},
 *   networkDenial?: () => string[], readStdin: () => string, git: (argv: string[]) => string,
 *   inventory: (root: string, directory: string, suffix: RegExp) => string[]}} GateDeps
 */

// Runs registry entries for a hook, a workflow selector, or a test target.
// Every run stops at its first failing entry and names it. The dependencies
// (run, io, clock, env, execPath, stdin, git, inventory) are injected so the runner is tested
// without a process, a file system, or a repository.
const zero = /^0+$/u;
const pushUpdateFields = 4;
/** @type {Record<string, "entry" | "base" | "head" | "messageFile">} */
const selectorFlags = {
  "--base": "base",
  "--entry": "entry",
  "--head": "head",
  "--message-file": "messageFile",
};

/**
 * @typedef {{surface?: string, entry?: string, base?: string, head?: string, messageFile?: string, pushUpdatesStdin?: boolean}} GateOptions
 */
/**
 * @param {string[]} args
 * @returns {GateOptions}
 */
export function parseGateArgs(args) {
  const [surface, ...rest] = args;
  /** @type {GateOptions} */
  const options = { surface };
  for (let index = 0; index < rest.length; index += 1) {
    const flag = rest[index];
    if (flag === "--push-updates-stdin") {
      options.pushUpdatesStdin = true;
    } else if (flag !== undefined && selectorFlags[flag] !== undefined && Object.hasOwn(selectorFlags, flag)) {
      const value = rest[index + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new Error(`${flag} needs a value`);
      }
      options[selectorFlags[flag]] = value;
      index += 1;
    } else {
      throw new Error(`Unknown gate option: ${flag}`);
    }
  }
  return options;
}

// Turns git's pre-push update lines into the commit ranges to scan. A deleted
// ref pushes nothing, so it adds no range. A new ref starts at the merge base
// with origin/main, because its remote side has no commit yet.
/**
 * @param {string} text
 * @param {(head: string, ref: string) => string} mergeBase
 * @returns {import("./gates.mjs").GateRange[]}
 */
export function pushRanges(text, mergeBase) {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) {
    throw new Error("pre-push received no pushed range on standard input");
  }
  const ranges = [];
  for (const line of lines) {
    const fields = line.split(/\s+/u);
    if (fields.length !== pushUpdateFields) {
      throw new Error("pre-push received a malformed update line");
    }
    const localSha = fields[1] ?? "";
    const remoteSha = fields[3] ?? "";
    if (zero.test(localSha)) {
      continue;
    }
    const base = zero.test(remoteSha) ? mergeBase(localSha, "origin/main") : remoteSha;
    ranges.push({ base, head: localSha });
  }
  return ranges;
}

// The network prefix of the unit commands, probed once per run and only when a unit entry asks for it.
/**
 * @param {GateDeps} deps
 * @returns {() => string[]}
 */
function networkDenialOnce(deps) {
  /** @type {string[] | undefined} */
  let prefix;
  return () => {
    prefix ??= deps.networkDenial ? deps.networkDenial() : [];
    return prefix;
  };
}

/**
 * @param {string | undefined} surface
 * @param {GateOptions} options
 * @param {GateDeps} deps
 * @returns {import("./gates.mjs").GateContext}
 */
function contextFor(surface, options, deps) {
  /** @type {import("./gates.mjs").GateContext} */
  const ctx = {
    base: options.base,
    captured: {},
    execPath: deps.execPath,
    head: options.head,
    inventory: (directory, suffix) => deps.inventory(deps.root, directory, suffix),
    messageFile: options.messageFile,
    networkDenial: networkDenialOnce(deps),
    ranges: [],
    root: deps.root,
    start: 0,
  };
  if (surface === "pre-push") {
    if (!options.pushUpdatesStdin) {
      throw new Error("pre-push needs --push-updates-stdin");
    }
    ctx.ranges = pushRanges(deps.readStdin(), (head, ref) => deps.git(["merge-base", head, ref]));
  }
  return ctx;
}

/**
 * @param {import("./gates.mjs").GateStep} step
 * @param {import("./gates.mjs").GateContext} ctx
 * @param {GateDeps} deps
 * @returns {unknown}
 */
function runStep(step, ctx, deps) {
  if (step.ensure !== undefined) {
    return deps.io.mkdirSync(path.join(ctx.root, step.ensure), { recursive: true });
  }
  if (step.remove !== undefined) {
    return deps.io.rmSync(path.join(ctx.root, step.remove), {
      force: true,
      recursive: true,
    });
  }
  if (step.coverage !== undefined) {
    if (ctx.start === undefined) {
      throw new Error("Gate start time is missing");
    }
    return checkCoverage(ctx.root, ctx.start, deps.io, undefined, [step.coverage]);
  }
  const [command, ...args] = step.argv;
  if (command === undefined) {
    throw new Error("Gate command is empty");
  }
  const declared = typeof step.env === "function" ? step.env(ctx) : (step.env ?? {});
  const env = Object.fromEntries(
    Object.entries({ ...deps.env, ...declared }).filter(
      ([name]) => !Object.hasOwn(declared, name) || declared[name] !== undefined
    )
  );
  const captures = step.captureAs !== undefined || step.mustBeSilent === true;
  const result = checked(
    command,
    args,
    {
      cwd: ctx.root,
      encoding: "utf8",
      env,
      stdio: captures ? "pipe" : "inherit",
    },
    deps.run
  );
  if (captures) {
    if (typeof result.stdout !== "string") {
      throw new TypeError(`${command} returned no text output`);
    }
    const output = result.stdout.trim();
    if (step.captureAs !== undefined) {
      if (!output) {
        throw new Error(`${command} printed no ${step.captureAs}`);
      }
      ctx.captured[step.captureAs] = output;
    }
    if (step.mustBeSilent === true && output) {
      throw new Error(`${command} printed output on a clean tree: ${output}`);
    }
  }
  return result;
}

/**
 * @param {(typeof registry)[number]} item
 * @param {import("./gates.mjs").GateContext} ctx
 * @param {GateDeps} deps
 * @returns {void}
 */
function runEntry(item, ctx, deps) {
  ctx.start = deps.now();
  for (const step of item.run.argv(ctx)) {
    runStep(step, ctx, deps);
  }
}

/**
 * @param {(typeof registry)[number][]} items
 * @param {import("./gates.mjs").GateContext} ctx
 * @param {GateDeps} deps
 * @param {string} label
 * @returns {void}
 */
function runList(items, ctx, deps, label) {
  for (const item of items) {
    try {
      runEntry(item, ctx, deps);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`${label}: entry ${item.id} failed: ${message}`, { cause: error });
    }
  }
}

// The hook and workflow surfaces: every entry of the surface in registry order,
// or the one entry an --entry selector names.
/**
 * @param {GateOptions} options
 * @param {GateDeps} deps
 * @returns {void}
 */
export function runSurface(options, deps) {
  if (options.surface === undefined || !surfaces.includes(options.surface)) {
    throw new Error(`Unknown gate surface: ${options.surface}`);
  }
  const { surface } = options;
  let items = registry.filter((item) => item.surfaces.includes(surface));
  if (options.entry !== undefined) {
    items = items.filter((item) => item.id === options.entry);
    if (items.length === 0) {
      throw new Error(`${options.surface} has no entry ${options.entry}`);
    }
  }
  const ctx = contextFor(options.surface, options, deps);
  runList(items, ctx, deps, `gate ${options.surface}`);
}

// A test target: the named entries, in the order the target lists them.
/**
 * @param {keyof typeof targets} name
 * @param {GateDeps} deps
 * @returns {void}
 */
export function runTarget(name, deps) {
  const items = targets[name].map((id) => {
    const item = registry.find((candidate) => candidate.id === id);
    if (!item) {
      throw new Error(`Unknown gate entry: ${id}`);
    }
    return item;
  });
  runList(items, contextFor(undefined, {}, deps), deps, name);
}
