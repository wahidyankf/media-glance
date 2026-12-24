import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { JSDOM } from "jsdom";
import { captureMediaSnapshot, mediaFitReady } from "#test/browser/journey.mjs";

await test("snapshot hook runs after readiness and before reading and disposing the handle", async () => {
  /** @type {string[]} */
  const events = [];
  const expected = {
    declaredWidth: "100%",
    diagramWidth: 1,
    font: "16px",
    imageFit: "100%",
    imageStyle: "1px",
    imageWidth: 1,
    maxWidth: "100%",
    panelScroll: 0,
    selected: "doc.md",
    sidebarScroll: 0,
    visible: true,
  };
  const page = {
    waitForFunction: async () => {
      events.push("ready");
      return {
        dispose: async () => {
          events.push("dispose");
        },
        jsonValue: async () => {
          events.push("read");
          return expected;
        },
      };
    },
  };
  const snapshot = await captureMediaSnapshot(page, {
    afterReady: async () => {
      events.push("redraw");
    },
  });
  assert.deepEqual(snapshot, expected);
  assert.deepEqual(events, ["ready", "redraw", "read", "dispose"]);
});

await test("snapshot handle is disposed when the post-readiness hook fails", async () => {
  /** @type {string[]} */
  const events = [];
  const page = {
    waitForFunction: async () => ({
      dispose: async () => {
        events.push("dispose");
      },
      jsonValue: async () => {
        events.push("read");
        return false;
      },
    }),
  };
  await assert.rejects(
    captureMediaSnapshot(page, {
      afterReady: async () => {
        throw new Error("redraw failed");
      },
    }),
    /redraw failed/u
  );
  assert.deepEqual(events, ["dispose"]);
});

await test("media readiness waits when a viewer has no output yet", () => {
  const expectedViewers = 3;
  const dom = new JSDOM('<div class="media-viewer"><img></div>'.repeat(expectedViewers));
  try {
    /** @type {unknown} */
    const result = runInNewContext(`(${mediaFitReady.toString()})()`, {
      document: dom.window.document,
    });
    assert.equal(result, false);
  } finally {
    dom.window.close();
  }
});
