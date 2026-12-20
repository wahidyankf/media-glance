import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import { createFileFinder } from "#web/finder.js";
import { JSDOM } from "jsdom";

function fixture() {
  const dom = new JSDOM(
    '<button id="search-files"></button><dialog id="file-finder"><input id="file-finder-query"><p id="file-finder-status"></p><div id="file-finder-results"></div><button id="file-finder-close"></button></dialog>'
  );
  const { window } = dom;
  const { document } = window;
  const dialog = document.querySelector("dialog");
  const input = document.querySelector("input");
  const opener = document.querySelector("#search-files");
  const status = document.querySelector("#file-finder-status");
  const results = document.querySelector("#file-finder-results");
  if (!dialog || !input || !opener || !status || !results) {
    throw new Error("incomplete fixture");
  }
  dialog.showModal = () => {
    dialog.open = true;
  };
  dialog.close = () => {
    dialog.open = false;
  };
  const controller = new window.AbortController();
  /** @type {(() => void) | undefined} */
  let timer;
  let calls = 0;
  /** @type {unknown} */
  let body = { entries: [{ name: "bad.md", path: "bad.md" }] };
  /** @type {unknown[]} */
  const reported = [];
  const failure = new Error("navigation failed");
  window.reportError = (error) => {
    reported.push(error);
  };
  const finder = createFileFinder({
    AbortController: window.AbortController,
    clearTimeout() {
      timer = undefined;
    },
    document,
    fetch: async () => {
      calls++;
      return Response.json(body);
    },
    navigate: async () => {
      throw failure;
    },
    setTimeout(handler) {
      timer = handler;
      return 1;
    },
    signal: controller.signal,
  });
  opener.dispatchEvent(new window.Event("click"));
  /** @param {unknown} value */
  function setBody(value) {
    body = value;
  }
  return {
    body: setBody,
    calls: () => calls,
    controller,
    dom,
    failure,
    finder,
    input,
    reported,
    results,
    run: () => {
      if (!timer) {
        throw new Error("no scheduled search");
      }
      timer();
    },
    status,
    window,
  };
}

await test("The finder counts Unicode code points at the query limit", async () => {
  const maximumQueryLength = 256;
  await Promise.all(
    ["a", "😀"].map(async (character) => {
      const f = fixture();
      f.input.value = character.repeat(maximumQueryLength);
      f.input.dispatchEvent(new f.window.Event("input"));
      f.run();
      await settle();
      f.input.value = character.repeat(maximumQueryLength + 1);
      f.input.dispatchEvent(new f.window.Event("input"));
      assert.equal(f.status.textContent, "Search queries can contain at most 256 characters.");
      assert.equal(f.calls(), 1);
      f.finder.dispose();
      f.controller.abort();
      f.dom.window.close();
    })
  );
});

await test("The finder rejects a malformed search entry", async () => {
  const f = fixture();
  f.body({ entries: [{ name: 17, path: "doc.md" }] });
  f.input.value = "doc";
  f.input.dispatchEvent(new f.window.Event("input"));
  f.run();
  await settle();
  assert.equal(f.status.textContent, "Invalid file search response");
  assert.equal(f.results.children.length, 0);
  f.finder.dispose();
  f.controller.abort();
  f.dom.window.close();
});

await test("The finder reports a rejected result navigation", async () => {
  const f = fixture();
  f.input.value = "bad";
  f.input.dispatchEvent(new f.window.Event("input"));
  f.run();
  await settle();
  const option = f.results.querySelector("button");
  assert.ok(option);
  option.click();
  await settle();
  assert.deepEqual(f.reported, [f.failure]);
  f.finder.dispose();
  f.controller.abort();
  f.dom.window.close();
});
