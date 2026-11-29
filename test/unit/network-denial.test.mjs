import assert from "node:assert/strict";
import test from "node:test";
import {
  networkDenialPrefix,
  notFeasible,
} from "../../scripts/network-denial.mjs";

const macosLimit =
  "network denial unavailable on macOS; the lint layer bans network calls in unit tests";

// A command runner that records each probe and answers with the given exit status.
function probe(status) {
  const calls = [];
  const run = (command, argv, options) => {
    calls.push({ command, argv, options });
    return { status };
  };
  return { run, calls };
}

// One denial decision: the probe answers with the status, and the lines it prints are kept.
function decide({ status, platform = "linux", env = {} }) {
  const { run, calls } = probe(status);
  const lines = [];
  const attempt = () =>
    networkDenialPrefix({
      run,
      platform,
      env,
      log: (line) => lines.push(line),
    });
  return { attempt, calls, lines };
}

test("a Linux host whose unshare probe succeeds runs the unit commands under unshare", () => {
  const { attempt, calls, lines } = decide({ status: 0 });
  assert.deepEqual(attempt(), ["unshare", "-rn", "--"]);
  assert.deepEqual(
    calls.map((call) => [call.command, call.argv]),
    [["unshare", ["-rn", "true"]]],
  );
  assert.deepEqual(lines, []);
});

test("a Linux host whose probe fails outside CI prints one line and runs without a prefix", () => {
  const { attempt, lines } = decide({ status: 1 });
  assert.deepEqual(attempt(), []);
  assert.deepEqual(lines, [notFeasible]);
  assert.equal(notFeasible, "network denial not feasible on this host");
});

test("a probe that cannot start, with no exit status, is not feasible outside CI", () => {
  const { attempt, lines } = decide({ status: null });
  assert.deepEqual(attempt(), []);
  assert.deepEqual(lines, [notFeasible]);
});

test("CI counts only the exact value true, so any other value keeps the local warning", () => {
  const { attempt, lines } = decide({ status: 1, env: { CI: "1" } });
  assert.deepEqual(attempt(), []);
  assert.deepEqual(lines, [notFeasible]);
});

test("in CI on Linux a working probe wraps the unit command in unshare", () => {
  const { attempt, lines } = decide({ status: 0, env: { CI: "true" } });
  assert.deepEqual(attempt(), ["unshare", "-rn", "--"]);
  assert.deepEqual(lines, []);
});

test("in CI on Linux a failing probe fails the entry with one line that names the cause", () => {
  const { attempt, lines } = decide({ status: 1, env: { CI: "true" } });
  assert.throws(attempt, (error) => {
    assert.match(error.message, /^network denial unavailable in CI: /);
    assert.match(error.message, /unshare -rn true exited with 1/);
    assert.equal(error.message.includes("\n"), false);
    return true;
  });
  assert.deepEqual(lines, []);
});

test("in CI on Linux a probe with no exit status fails the entry and names that cause", () => {
  const { attempt, lines } = decide({ status: null, env: { CI: "true" } });
  assert.throws(attempt, /unshare -rn true exited with no status/);
  assert.deepEqual(lines, []);
});

test("on macOS the probe is not run and the platform limit is printed as one line", () => {
  const { attempt, calls, lines } = decide({ status: 0, platform: "darwin" });
  assert.deepEqual(attempt(), []);
  assert.deepEqual(calls, []);
  assert.deepEqual(lines, [macosLimit]);
});

test("on macOS in CI the platform limit is printed and the run proceeds", () => {
  const { attempt, lines } = decide({
    status: 0,
    platform: "darwin",
    env: { CI: "true" },
  });
  assert.deepEqual(attempt(), []);
  assert.deepEqual(lines, [macosLimit]);
});
