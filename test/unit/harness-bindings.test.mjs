import assert from "node:assert/strict";
import { execPath, stderr as errorStream } from "node:process";
import test from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import openCode, { backgroundTaskCount, runProcess as openCodeRunProcess } from "#opencode/generate-adapters.ts";
import piGuard from "#pi/agent-policy.js";
import piGeneration, { runProcess as piRunProcess } from "#pi/generate-adapters.js";
import { drainMicrotasks } from "./microtasks.mjs";

const REPEATED_GENERATION_CALLS = 2;
const SETTLE_TURNS = 5;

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

/** @typedef {[Error | null, string, string]} Answer */
/** @typedef {{command: string, args: readonly string[], options: {timeout: number} | undefined, complete: (answer: Answer) => void}} ExecutionCall */
/** @typedef {(command: string, args: readonly string[], options?: {timeout: number}) => Promise<{stdout: string, stderr: string}>} FixtureRunner */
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
   * @param {{timeout: number}} [options]
   * @returns {Promise<{stdout: string, stderr: string}>} The run's settlement.
   */
  const run = (command, args, options) => {
    /** @type {PromiseWithResolvers<{stdout: string, stderr: string}>} */
    const { promise, resolve, reject } = Promise.withResolvers();
    /** @param {Answer} result */
    const complete = ([error, stdout, stderr]) => {
      if (error) {
        reject(Object.assign(error, { stderr, stdout }));
      } else {
        resolve({ stderr, stdout });
      }
    };
    calls.push({ args, command, complete, options });
    if (answer) {
      complete(answer);
    }
    return promise;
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

const pathReadCall = { input: { path: "a" }, toolName: "read" };
// Judge one call through the guard, with the given module loader.
/** @typedef {(root: string, cwd: string, tool: string, input: Record<string, unknown>) => string} Judge */
/**
 * @param {(url: string) => Promise<{judge?: Judge}>} loadModule
 * @param {{toolName: string, input: {path: string}}} [event]
 * @returns {Promise<{block: boolean, reason: string} | undefined>} The guard decision.
 */
function judged(loadModule, event = pathReadCall) {
  return toolHandler(loadModule)(event, { cwd: "/work" });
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
  const [call] = calls;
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
  await Promise.all(
    broken.map(async (loader) => {
      assert.deepEqual(await judged(loader), { block: true, reason: refused });
    })
  );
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
  /** @type {((value?: unknown) => void) | undefined} */
  let wake;
  /** @type {Parameters<Parameters<typeof openCode.setup>[0]["event"]["subscribe"]>[0] | undefined} */
  let filter;
  /** @type {PromiseWithResolvers<void>} */
  const { promise: ended, resolve: stopped } = Promise.withResolvers();
  /** @returns {Promise<void>} Resolves once the queue holds an event. */
  const untilQueued = async () => {
    if (queue.length === 0) {
      await new Promise((resolve) => {
        wake = resolve;
      });
      await untilQueued();
    }
  };
  /**
   * @yields {{type: string}} Each queued session event, in order, as it arrives.
   * @returns {AsyncGenerator<{type: string}, void, undefined>} The queued session events.
   */
  async function* streamQueued() {
    await untilQueued();
    const next = queue.shift();
    if (!next) {
      throw new Error("Expected a queued event");
    }
    yield next.event;
    next.handled();
    yield* streamQueued();
  }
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
      yield* streamQueued();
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

void test("OpenCode releases each background task once it settles", async () => {
  const before = backgroundTaskCount();
  const host = await load();
  await host.created();
  await host.created();
  await nextTurn();
  assert.equal(backgroundTaskCount(), before + 1, "only this load's watch loop may still be running");
  assert.deepEqual(host.warnings, []);
});

void test("OpenCode never runs two generations at once", async () => {
  const host = await load({ answer: null });
  await host.created();
  assert.equal(host.calls.length, 1);
  assert.ok(host.calls[0]);
  host.calls[0].complete([null, "", ""]);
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

void test("the Pi process runner returns what a run wrote and rejects a failed run with its stderr", async () => {
  const done = await piRunProcess(execPath, ["-e", "process.stdout.write('out'); process.stderr.write('note');"], {
    timeout: 10_000,
  });
  assert.deepEqual(done, { stderr: "note", stdout: "out" });
  await assert.rejects(
    piRunProcess(execPath, ["-e", "process.stderr.write('bad'); process.exit(3)"], { timeout: 10_000 }),
    (error) =>
      error instanceof Error && "stderr" in error && error.stderr === "bad" && /Command failed/u.test(error.message)
  );
  await assert.rejects(piRunProcess("/nonexistent/adapter-runner", [], { timeout: 10_000 }), /ENOENT/u);
});

void test("the OpenCode process runner returns what a run wrote and rejects a failed run with its stderr", async () => {
  const done = await openCodeRunProcess(execPath, ["-e", "process.stdout.write('out');"]);
  assert.deepEqual(done, { stderr: "", stdout: "out" });
  await assert.rejects(
    openCodeRunProcess(execPath, ["-e", "process.stderr.write('bad'); process.exit(3)"]),
    (error) => error instanceof Error && "stderr" in error && error.stderr === "bad"
  );
  await assert.rejects(openCodeRunProcess("/nonexistent/adapter-runner", []), /ENOENT/u);
});

void test("OpenCode writes its warning to standard error by default and never warns for a non-error rejection", async (context) => {
  /** @type {string[]} */
  const written = [];
  /**
   * @param {string} chunk - The text written to standard error.
   * @returns {boolean} Always true, as a write sink reports success.
   */
  const captureWrite = (chunk) => {
    written.push(chunk);
    return true;
  };
  context.mock.method(errorStream, "write", captureWrite);
  const quiet = {
    async *subscribe() {
      yield* [];
    },
  };
  await openCode.setup({ event: quiet }, { run: async () => ({ stderr: "warning: stale\n", stdout: "" }) });
  await drainMicrotasks(SETTLE_TURNS);
  assert.deepEqual(written, ["warning: stale\n"]);
  written.length = 0;
  /** @type {unknown} */
  const plainFailure = "plain";
  await openCode.setup(
    {
      event: quiet,
    },
    {
      run: async () => {
        throw plainFailure;
      },
    }
  );
  await drainMicrotasks(SETTLE_TURNS);
  assert.deepEqual(written, []);
});
