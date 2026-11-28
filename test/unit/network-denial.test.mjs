import assert from "node:assert/strict";
import test from "node:test";
import {
  networkDenialPrefix,
  notFeasible,
} from "../../scripts/network-denial.mjs";

// A command runner that records each probe and answers with the given exit status.
function probe(status) {
  const calls = [];
  const run = (command, argv, options) => {
    calls.push({ command, argv, options });
    return { status };
  };
  return { run, calls };
}

test("a Linux host whose unshare probe succeeds runs the unit commands under unshare", () => {
  const { run, calls } = probe(0);
  const lines = [];
  assert.deepEqual(
    networkDenialPrefix({
      run,
      platform: "linux",
      log: (line) => lines.push(line),
    }),
    ["unshare", "-rn", "--"],
  );
  assert.deepEqual(
    calls.map((call) => [call.command, call.argv]),
    [["unshare", ["-rn", "true"]]],
  );
  assert.deepEqual(lines, []);
});

test("a Linux host whose probe fails prints one line and runs without a prefix", () => {
  const { run } = probe(1);
  const lines = [];
  assert.deepEqual(
    networkDenialPrefix({
      run,
      platform: "linux",
      log: (line) => lines.push(line),
    }),
    [],
  );
  assert.deepEqual(lines, [notFeasible]);
  assert.equal(notFeasible, "network denial not feasible on this host");
});

test("a probe that cannot start, with no exit status, is not feasible", () => {
  const { run } = probe(null);
  const lines = [];
  assert.deepEqual(
    networkDenialPrefix({
      run,
      platform: "linux",
      log: (line) => lines.push(line),
    }),
    [],
  );
  assert.deepEqual(lines, [notFeasible]);
});

test("a host that is not Linux does not probe, and prints the same one line", () => {
  const { run, calls } = probe(0);
  const lines = [];
  assert.deepEqual(
    networkDenialPrefix({
      run,
      platform: "darwin",
      log: (line) => lines.push(line),
    }),
    [],
  );
  assert.deepEqual(calls, []);
  assert.deepEqual(lines, [notFeasible]);
});
