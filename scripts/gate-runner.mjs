import { join } from "node:path";
import { checked } from "./command.mjs";
import { checkCoverage } from "./coverage.mjs";
import { registry, surfaces, targets } from "./gates.mjs";

// Runs registry entries for a hook, a workflow selector, or a test target.
// Every run stops at its first failing entry and names it. The dependencies
// (run, io, clock, env, execPath, stdin, git, inventory) are injected so the runner is tested
// without a process, a file system, or a repository.
const zero = /^0+$/;
const selectorFlags = {
  "--entry": "entry",
  "--base": "base",
  "--head": "head",
  "--message-file": "messageFile",
};

export function parseGateArgs(args) {
  const [surface, ...rest] = args;
  const options = { surface };
  for (let index = 0; index < rest.length; index += 1) {
    const flag = rest[index];
    if (flag === "--push-updates-stdin") {
      options.pushUpdatesStdin = true;
    } else if (Object.hasOwn(selectorFlags, flag)) {
      const value = rest[index + 1];
      if (value === undefined || value.startsWith("--"))
        throw new Error(`${flag} needs a value`);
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
export function pushRanges(text, mergeBase) {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0)
    throw new Error("pre-push received no pushed range on standard input");
  const ranges = [];
  for (const line of lines) {
    const fields = line.split(/\s+/);
    if (fields.length !== 4)
      throw new Error("pre-push received a malformed update line");
    const [, localSha, , remoteSha] = fields;
    if (zero.test(localSha)) continue;
    const base = zero.test(remoteSha)
      ? mergeBase(localSha, "origin/main")
      : remoteSha;
    ranges.push({ base, head: localSha });
  }
  return ranges;
}

// The network prefix of the unit commands, probed once per run and only when a unit entry asks for it.
function networkDenialOnce(deps) {
  let prefix;
  return () => {
    prefix ??= deps.networkDenial ? deps.networkDenial() : [];
    return prefix;
  };
}

function contextFor(surface, options, deps) {
  const ctx = {
    root: deps.root,
    networkDenial: networkDenialOnce(deps),
    base: options.base,
    head: options.head,
    messageFile: options.messageFile,
    execPath: deps.execPath,
    inventory: (directory, suffix) =>
      deps.inventory(deps.root, directory, suffix),
    captured: {},
    ranges: [],
    start: 0,
  };
  if (surface === "pre-push") {
    if (!options.pushUpdatesStdin)
      throw new Error("pre-push needs --push-updates-stdin");
    ctx.ranges = pushRanges(deps.readStdin(), (head, ref) =>
      deps.git(["merge-base", head, ref]),
    );
  }
  return ctx;
}

function runStep(step, ctx, deps) {
  if (step.ensure !== undefined)
    return deps.io.mkdirSync(join(ctx.root, step.ensure), { recursive: true });
  if (step.remove !== undefined)
    return deps.io.rmSync(join(ctx.root, step.remove), {
      recursive: true,
      force: true,
    });
  if (step.coverage !== undefined)
    return checkCoverage(ctx.root, ctx.start, deps.io, undefined, [
      step.coverage,
    ]);
  const [command, ...args] = step.argv;
  const declared =
    typeof step.env === "function" ? step.env(ctx) : (step.env ?? {});
  const env = { ...deps.env };
  for (const [name, value] of Object.entries(declared)) {
    if (value === undefined) delete env[name];
    else env[name] = value;
  }
  const captures = step.captureAs !== undefined || step.mustBeSilent === true;
  const result = checked(
    command,
    args,
    {
      cwd: ctx.root,
      env,
      encoding: "utf8",
      stdio: captures ? "pipe" : "inherit",
    },
    deps.run,
  );
  if (step.captureAs !== undefined) {
    const value = result.stdout.trim();
    if (!value) throw new Error(`${command} printed no ${step.captureAs}`);
    ctx.captured[step.captureAs] = value;
  }
  if (step.mustBeSilent === true && result.stdout.trim())
    throw new Error(
      `${command} printed output on a clean tree: ${result.stdout.trim()}`,
    );
  return result;
}

function runEntry(item, ctx, deps) {
  ctx.start = deps.now();
  for (const step of item.run.argv(ctx)) runStep(step, ctx, deps);
}

function runList(items, ctx, deps, label) {
  for (const item of items) {
    try {
      runEntry(item, ctx, deps);
    } catch (error) {
      throw new Error(`${label}: entry ${item.id} failed: ${error.message}`);
    }
  }
}

// The hook and workflow surfaces: every entry of the surface in registry order,
// or the one entry an --entry selector names.
export function runSurface(options, deps) {
  if (!surfaces.includes(options.surface))
    throw new Error(`Unknown gate surface: ${options.surface}`);
  let items = registry.filter((item) =>
    item.surfaces.includes(options.surface),
  );
  if (options.entry !== undefined) {
    items = items.filter((item) => item.id === options.entry);
    if (items.length === 0)
      throw new Error(`${options.surface} has no entry ${options.entry}`);
  }
  const ctx = contextFor(options.surface, options, deps);
  runList(items, ctx, deps, `gate ${options.surface}`);
}

// A test target: the named entries, in the order the target lists them.
export function runTarget(name, deps) {
  const items = targets[name].map((id) =>
    registry.find((item) => item.id === id),
  );
  runList(items, contextFor(undefined, {}, deps), deps, name);
}
