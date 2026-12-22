import assert from "node:assert/strict";
import test from "node:test";
import openCode from "../../.opencode/plugins/generate-adapters.ts";
import piGuard from "../../.pi/extensions/agent-policy.js";
import piGeneration from "../../.pi/extensions/generate-adapters.js";

const REPEATED_GENERATION_CALLS = 2;

const generator = /\/scripts\/generate-local-adapters\.sh$/u;
const refused = "Repository secret policy could not judge this call; tool refused.";

/**
 * @param {import("../../.pi/extensions/generate-adapters.js").StartRunner} run - Synthetic process runner.
 * @returns {(event: unknown, context: import("../../.pi/extensions/generate-adapters.js").StartContext) => Promise<void>} The session callback.
 */
function sessionHandler(run) {
  /** @type {((event: unknown, context: import("../../.pi/extensions/generate-adapters.js").StartContext) => Promise<void>) | undefined} */
  let handler;
  piGeneration(
    {
      on: (_event, registered) => {
        handler = registered;
      },
    },
    run
  );
  assert.ok(handler);
  return handler;
}

/**
 * @param {(url: string) => Promise<import("../../.pi/extensions/agent-policy.js").GuardModule>} [moduleLoader] - Synthetic module loader.
 * @returns {(event: import("../../.pi/extensions/agent-policy.js").ToolCall, context: import("../../.pi/extensions/agent-policy.js").ToolContext) => Promise<import("../../.pi/extensions/agent-policy.js").ToolDecision>} The tool callback.
 */
function toolHandler(moduleLoader) {
  /** @type {((event: import("../../.pi/extensions/agent-policy.js").ToolCall, context: import("../../.pi/extensions/agent-policy.js").ToolContext) => Promise<import("../../.pi/extensions/agent-policy.js").ToolDecision>) | undefined} */
  let handler;
  piGuard(
    {
      on: (_event, registered) => {
        handler = registered;
      },
    },
    moduleLoader
  );
  assert.ok(handler);
  return handler;
}

/** @typedef {(error: Error | null, stdout: string, stderr: string) => void} Completion */
/** @typedef {{command: string, args: readonly string[], options: {timeout: number} | undefined, done: Completion}} ExecutionCall */
/** @typedef {(command: string, args: readonly string[], optionsOrDone: {timeout: number} | Completion, callback?: Completion) => void} FixtureRunner */
// A process double that answers each run with what the case gives it.
/**
 * @param {[Error | null, string, string] | null} [answer]
 * @returns {{calls: ExecutionCall[], run: FixtureRunner}} The recorded executions and runner.
 */
function runner(answer = [null, "", ""]) {
  /** @type {ExecutionCall[]} */
  const calls = [];
  /**
   * @param {string} command
   * @param {readonly string[]} args
   * @param {{timeout: number} | ((error: Error | null, stdout: string, stderr: string) => void)} optionsOrDone
   * @param {(error: Error | null, stdout: string, stderr: string) => void} [callback]
   */
  const run = (command, args, optionsOrDone, callback) => {
    const done = typeof optionsOrDone === "function" ? optionsOrDone : callback;
    if (!done) {
      throw new Error("Expected an execution callback");
    }
    const options = typeof optionsOrDone === "function" ? undefined : optionsOrDone;
    calls.push({ args, command, done, options });
    if (answer) {
      done(...answer);
    }
  };
  return { calls, run };
}

/**
 * @param {[Error | null, string, string] | null} answer
 * @param {boolean} hasUI
 * @returns {Promise<{calls: ExecutionCall[], notes: [string, string][]}>} The executions and notifications.
 */
async function startPi(answer, hasUI) {
  const { calls, run } = runner(answer);
  /** @type {[string, string][]} */
  const notes = [];
  /** @type {{notify: (message: string, level: string) => number}} */
  const ui = { notify: (message, level) => notes.push([message, level]) };
  await sessionHandler(run)({}, { hasUI, ui });
  return { calls, notes };
}

void test("a Pi session start runs the generator within its time limit", async () => {
  const { calls, notes } = await startPi([null, "", ""], true);
  assert.equal(calls.length, 1);
  assert.ok(calls[0]);
  assert.ok(calls[0].args[0]);
  assert.equal(calls[0].command, "bash");
  assert.match(calls[0].args[0], generator);
  assert.deepEqual(calls[0].options, { timeout: 120_000 });
  assert.deepEqual(notes, []);
});

void test("a Pi session start shows the generator's warning only with a UI", async () => {
  /** @type {[Error | null, string, string]} */
  const warned = [new Error("exit"), "", "warning: stale\n"];
  const withUi = await startPi(warned, true);
  assert.deepEqual(withUi.notes, [["warning: stale", "warning"]]);
  const withoutUi = await startPi(warned, false);
  assert.deepEqual(withoutUi.notes, []);
});

// Judge one call through the guard, with the given module loader.
/** @typedef {(root: string, cwd: string, tool: string, input: Record<string, unknown>) => string} Judge */
/**
 * @param {(url: string) => Promise<{judge?: Judge}>} load
 * @param {{toolName: string, input: {path: string}}} [event]
 * @returns {Promise<{block: boolean, reason: string} | undefined>} The guard decision.
 */
function judged(load, event = { input: { path: "a" }, toolName: "read" }) {
  return toolHandler(load)(event, { cwd: "/work" });
}

void test("the Pi guard asks the judgement about the call and obeys it", async () => {
  let loaded = "";
  /** @type {[string, string, string, Record<string, unknown>][]} */
  const calls = [];
  /**
   * @param {string} reason
   * @returns {(url: string) => Promise<{judge: Judge}>} The module loader.
   */
  const answering = (reason) => async (url) => {
    loaded = url;
    return {
      /**
       * @param {string} root
       * @param {string} cwd
       * @param {string} tool
       * @param {Record<string, unknown>} input
       * @returns {string} The requested reason.
       */
      judge: (root, cwd, tool, input) => {
        calls.push([root, cwd, tool, input]);
        return reason;
      },
    };
  };
  assert.deepEqual(await judged(answering("denied")), {
    block: true,
    reason: "denied",
  });
  assert.match(loaded, /\/scripts\/pi-guard\.mjs$/u);
  const call = calls[0];
  assert.ok(call);
  const [root, ...rest] = call;
  assert.match(root, /\/$/u);
  assert.deepEqual(rest, ["/work", "read", { path: "a" }]);
  assert.equal(await judged(answering("")), undefined);
});

void test("the Pi guard refuses a call it cannot judge", async () => {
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
  for (const load of broken) {
    assert.deepEqual(await judged(load), { block: true, reason: refused });
  }
});

void test("by default the Pi guard loads the repository's judgement", async () => {
  // An undeclared argument is refused before the judgement reads anything.
  const handler = toolHandler();
  const answer = await handler({ input: { cwd: "/", path: "a" }, toolName: "read" }, { cwd: "/work" });
  assert.ok(answer);
  assert.equal(answer.block, true);
  assert.match(answer.reason, /read tool does not declare: cwd/u);
});

// Load the OpenCode plugin on a host double. created() is one session-created
// event; ended settles when the plugin stops reading the stream.
/**
 * @param {{answer?: [Error | null, string, string] | null, failure?: Error}} [options]
 * @returns {Promise<{calls: ExecutionCall[], warnings: string[], created: () => Promise<void>, ended: Promise<void>, filter: () => {readonly types: readonly string[]} | undefined}>} The session host.
 */
async function load({ answer, failure } = {}) {
  const { calls, run } = runner(answer);
  /** @type {string[]} */
  const warnings = [];
  /** @type {{event: {type: string}, handled: () => void}[]} */
  const queue = [];
  /** @type {(() => void) | undefined} */
  let wake;
  /** @type {Parameters<Parameters<typeof openCode.setup>[0]["event"]["subscribe"]>[0] | undefined} */
  let filter;
  /** @type {PromiseWithResolvers<void>} */
  const { promise: ended, resolve: stopped } = Promise.withResolvers();
  const event = {
    /**
     * @param {Parameters<Parameters<typeof openCode.setup>[0]["event"]["subscribe"]>[0]} options
     * @yields {{type: string}} A created session event.
     */
    async *subscribe(options) {
      filter = options;
      if (failure) {
        throw failure;
      }
      for (;;) {
        while (queue.length === 0) {
          /** @type {Promise<void>} */
          const waiting = new Promise((resolve) => {
            wake = resolve;
          });
          await waiting;
        }
        const next = queue.shift();
        if (!next) {
          throw new Error("Expected a queued event");
        }
        yield next.event;
        next.handled();
      }
    },
  };
  /** @param {string} message */
  const warn = (message) => {
    warnings.push(message);
    stopped();
  };
  await openCode.setup({ event }, { run, warn });
  /** @returns {Promise<void>} A handled session-created event. */
  const created = () =>
    new Promise((resolve) => {
      queue.push({ event: { type: "session.created" }, handled: resolve });
      wake?.();
    });
  return { calls, created, ended, filter: () => filter, warnings };
}

void test("OpenCode generates when it loads the project and for each new session", async () => {
  const host = await load();
  assert.equal(openCode.id, "generate-adapters");
  assert.deepEqual(host.filter(), { types: ["session.created"] });
  assert.equal(host.calls.length, 1);
  assert.ok(host.calls[0]);
  assert.ok(host.calls[0].args[0]);
  assert.equal(host.calls[0].command, "bash");
  assert.match(host.calls[0].args[0], generator);
  await host.created();
  assert.equal(host.calls.length, REPEATED_GENERATION_CALLS);
  assert.deepEqual(host.warnings, []);
});

void test("OpenCode never runs two generations at once", async () => {
  const host = await load({ answer: null });
  await host.created();
  assert.equal(host.calls.length, 1);
  assert.ok(host.calls[0]);
  host.calls[0].done(null, "", "");
  await host.created();
  assert.equal(host.calls.length, REPEATED_GENERATION_CALLS);
});

void test(
  "OpenCode warns with the generator's words, else the run's error",
  { concurrency: false },
  async (context) => {
    /** @type {[[Error | null, string, string], string[]][]} */
    const cases = [
      [[null, "", "warning: stale\n"], ["warning: stale"]],
      [[new Error("cannot run"), "", ""], ["cannot run"]],
      [[null, "", ""], []],
    ];
    await Promise.all(
      cases.map(([answer, warnings]) =>
        context.test(warnings.join(" ") || "No warning", async () => {
          const loaded = await load({ answer });
          assert.deepEqual(loaded.warnings, warnings);
        })
      )
    );
  }
);

void test("OpenCode warns when it can no longer watch for sessions", async () => {
  const host = await load({ failure: new Error("stream closed") });
  await host.ended;
  assert.deepEqual(host.warnings, ["warning: adapter generation stopped watching: Error: stream closed"]);
});
