import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { JSDOM } from "jsdom";
import { mediaFitReady } from "#test/browser/journey.mjs";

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
