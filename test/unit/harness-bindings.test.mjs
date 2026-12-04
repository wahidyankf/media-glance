import assert from "node:assert/strict";
import test from "node:test";
import openCode from "../../.opencode/plugins/generate-adapters.ts";
import piGuard from "../../.pi/extensions/agent-policy.js";
import piGeneration from "../../.pi/extensions/generate-adapters.js";

const generator = /\/scripts\/generate-local-adapters\.sh$/;
const refused =
  "Repository secret policy could not judge this call; tool refused.";

// Register a Pi extension on a host double and hand back its handlers.
function pi(extension, ...overrides) {
  const handlers = new Map();
  extension(
    { on: (event, handler) => handlers.set(event, handler) },
    ...overrides,
  );
  return handlers;
}

// A process double that answers each run with what the case gives it.
function runner(answer = [null, "", ""]) {
  const calls = [];
  const run = (command, args, ...rest) => {
    const done = rest.pop();
    calls.push({ command, args, options: rest[0], done });
    if (answer) done(...answer);
  };
  return { calls, run };
}

async function startPi(answer, hasUI) {
  const { calls, run } = runner(answer);
  const notes = [];
  const ui = { notify: (...note) => notes.push(note) };
  await pi(piGeneration, run).get("session_start")({}, { hasUI, ui });
  return { calls, notes };
}

test("a Pi session start runs the generator within its time limit", async () => {
  const { calls, notes } = await startPi([null, "", ""], true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].command, "bash");
  assert.match(calls[0].args[0], generator);
  assert.deepEqual(calls[0].options, { timeout: 120000 });
  assert.deepEqual(notes, []);
});

test("a Pi session start shows the generator's warning only with a UI", async () => {
  const warned = [new Error("exit"), "", "warning: stale\n"];
  assert.deepEqual((await startPi(warned, true)).notes, [
    ["warning: stale", "warning"],
  ]);
  assert.deepEqual((await startPi(warned, false)).notes, []);
});

// Judge one call through the guard, with the given module loader.
function judged(load, event = { toolName: "read", input: { path: "a" } }) {
  return pi(piGuard, load).get("tool_call")(event, { cwd: "/work" });
}

test("the Pi guard asks the judgement about the call and obeys it", async () => {
  const seen = [];
  const answering = (reason) => async (url) => {
    seen.push(url);
    return {
      judge: (...call) => {
        seen.push(call);
        return reason;
      },
    };
  };
  assert.deepEqual(await judged(answering("denied")), {
    block: true,
    reason: "denied",
  });
  assert.match(seen[0], /\/scripts\/pi-guard\.mjs$/);
  const [root, ...call] = seen[1];
  assert.match(root, /\/$/);
  assert.deepEqual(call, ["/work", "read", { path: "a" }]);
  assert.equal(await judged(answering("")), undefined);
});

test("the Pi guard refuses a call it cannot judge", async () => {
  const broken = [
    async () => {
      throw new Error("missing");
    },
    async () => ({}),
    async () => ({
      judge: () => {
        throw new Error("broken");
      },
    }),
  ];
  for (const load of broken)
    assert.deepEqual(await judged(load), { block: true, reason: refused });
});

test("by default the Pi guard loads the repository's judgement", async () => {
  // An undeclared argument is refused before the judgement reads anything.
  const handlers = pi(piGuard);
  const answer = await handlers.get("tool_call")(
    { toolName: "read", input: { path: "a", cwd: "/" } },
    { cwd: "/work" },
  );
  assert.equal(answer.block, true);
  assert.match(answer.reason, /read tool does not declare: cwd/);
});

// Load the OpenCode plugin on a host double. created() is one session-created
// event; ended settles when the plugin stops reading the stream.
async function load({ answer, failure } = {}) {
  const { calls, run } = runner(answer);
  const warnings = [];
  const queue = [];
  let wake;
  let filter;
  let stopped;
  const ended = new Promise((done) => {
    stopped = done;
  });
  const event = {
    async *subscribe(options) {
      filter = options;
      if (failure) throw failure;
      for (;;) {
        while (queue.length === 0)
          await new Promise((done) => {
            wake = done;
          });
        const next = queue.shift();
        yield next.event;
        next.handled();
      }
    },
  };
  const warn = (message) => {
    warnings.push(message);
    stopped();
  };
  await openCode.setup({ event }, { run, warn });
  const created = () =>
    new Promise((handled) => {
      queue.push({ event: { type: "session.created" }, handled });
      wake?.();
    });
  return { calls, warnings, created, ended, filter: () => filter };
}

test("OpenCode generates when it loads the project and for each new session", async () => {
  const host = await load();
  assert.equal(openCode.id, "generate-adapters");
  assert.deepEqual(host.filter(), { types: ["session.created"] });
  assert.equal(host.calls.length, 1);
  assert.equal(host.calls[0].command, "bash");
  assert.match(host.calls[0].args[0], generator);
  await host.created();
  assert.equal(host.calls.length, 2);
  assert.deepEqual(host.warnings, []);
});

test("OpenCode never runs two generations at once", async () => {
  const host = await load({ answer: null });
  await host.created();
  assert.equal(host.calls.length, 1);
  host.calls[0].done(null, "", "");
  await host.created();
  assert.equal(host.calls.length, 2);
});

test("OpenCode warns with the generator's words, else the run's error", async () => {
  const cases = [
    [[null, "", "warning: stale\n"], ["warning: stale"]],
    [[new Error("cannot run"), "", ""], ["cannot run"]],
    [[null, "", ""], []],
  ];
  for (const [answer, warnings] of cases)
    assert.deepEqual((await load({ answer })).warnings, warnings);
});

test("OpenCode warns when it can no longer watch for sessions", async () => {
  const host = await load({ failure: new Error("stream closed") });
  await host.ended;
  assert.deepEqual(host.warnings, [
    "warning: adapter generation stopped watching: Error: stream closed",
  ]);
});
