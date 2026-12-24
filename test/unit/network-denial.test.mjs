import assert from "node:assert/strict";
import test from "node:test";
import { networkDenialPrefix, notFeasible } from "#scripts/network-denial.mjs";

const macosLimit = "network denial unavailable on macOS; the lint layer bans network calls in unit tests";

/** @typedef {{command: string, argv: string[], options: {stdio: "ignore"}}} ProbeCall */

// A command runner that records each probe and answers with the given exit status.
/**
 * @param {number | null} status
 * @returns {{calls: ProbeCall[], run: (command: string, argv: string[], options: {stdio: "ignore"}) => {status: number | null}}}
 */
function probe(status) {
  /** @type {ProbeCall[]} */
  const calls = [];
  /** @type {(command: string, argv: string[], options: {stdio: "ignore"}) => {status: number | null}} */
  const run = (command, argv, options) => {
    calls.push({ argv, command, options });
    return { status };
  };
  return { calls, run };
}

// One denial decision: the probe answers with the status, and the lines it prints are kept.
/**
 * @param {{status: number | null, platform?: string, env?: NodeJS.ProcessEnv}} options
 * @returns {{attempt: () => string[], calls: ProbeCall[], lines: string[]}}
 */
function decide({ status, platform = "linux", env = {} }) {
  const { run, calls } = probe(status);
  /** @type {string[]} */
  const lines = [];
  const attempt = () =>
    networkDenialPrefix({
      env,
      log: (line) => {
        lines.push(line);
      },
      platform,
      run,
    });
  return { attempt, calls, lines };
}

await test("a Linux host whose unshare probe succeeds runs the unit commands under unshare", () => {
  const { attempt, calls, lines } = decide({ status: 0 });
  assert.deepEqual(attempt(), ["unshare", "-rn", "--"]);
  assert.deepEqual(
    calls.map((call) => [call.command, call.argv]),
    [["unshare", ["-rn", "true"]]]
  );
  assert.deepEqual(lines, []);
});

await test("a Linux host whose probe fails outside CI prints one line and runs without a prefix", () => {
  const { attempt, lines } = decide({ status: 1 });
  assert.deepEqual(attempt(), []);
  assert.deepEqual(lines, [notFeasible]);
  assert.equal(notFeasible, "network denial not feasible on this host");
});

await test("a probe that cannot start, with no exit status, is not feasible outside CI", () => {
  const { attempt, lines } = decide({ status: null });
  assert.deepEqual(attempt(), []);
  assert.deepEqual(lines, [notFeasible]);
});

await test("CI counts only the exact value true, so any other value keeps the local warning", () => {
  const { attempt, lines } = decide({ env: { CI: "1" }, status: 1 });
  assert.deepEqual(attempt(), []);
  assert.deepEqual(lines, [notFeasible]);
});

await test("in CI on Linux a working probe wraps the unit command in unshare", () => {
  const { attempt, lines } = decide({ env: { CI: "true" }, status: 0 });
  assert.deepEqual(attempt(), ["unshare", "-rn", "--"]);
  assert.deepEqual(lines, []);
});

await test("in CI on Linux a failing probe fails the entry with one line that names the cause", () => {
  const { attempt, lines } = decide({ env: { CI: "true" }, status: 1 });
  assert.throws(attempt, {
    message:
      "network denial unavailable in CI: unshare -rn true exited with 1, so unit tests would run with network access",
  });
  assert.deepEqual(lines, []);
});

await test("in CI on Linux a probe with no exit status fails the entry and names that cause", () => {
  const { attempt, lines } = decide({ env: { CI: "true" }, status: null });
  assert.throws(attempt, /unshare -rn true exited with no status/u);
  assert.deepEqual(lines, []);
});

await test("on macOS the probe is not run and the platform limit is printed as one line", () => {
  const { attempt, calls, lines } = decide({ platform: "darwin", status: 0 });
  assert.deepEqual(attempt(), []);
  assert.deepEqual(calls, []);
  assert.deepEqual(lines, [macosLimit]);
});

await test("on macOS in CI the platform limit is printed and the run proceeds", () => {
  const { attempt, lines } = decide({
    env: { CI: "true" },
    platform: "darwin",
    status: 0,
  });
  assert.deepEqual(attempt(), []);
  assert.deepEqual(lines, [macosLimit]);
});
