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
  let shouldReject = false;
  /** @type {unknown} */
  let rejection;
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
      if (shouldReject) {
        throw rejection;
      }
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
  /** @param {unknown} value */
  function rejectFetch(value) {
    shouldReject = true;
    rejection = value;
  }
  return {
    body: setBody,
    calls: () => calls,
    controller,
    dom,
    failure,
    finder,
    input,
    rejectFetch,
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

await test("A non-Error search rejection gets the generic error message", async () => {
  const f = fixture();
  f.rejectFetch("offline");
  f.input.value = "file";
  f.input.dispatchEvent(new f.window.Event("input"));
  f.run();
  await settle();
  assert.equal(f.status.textContent, "File search failed.");
  assert.ok(f.status.classList.contains("error"));
  f.finder.dispose();
  f.controller.abort();
  f.dom.window.close();
});

await test("An aborted search does not show an error", async () => {
  const f = fixture();
  f.rejectFetch({ name: "AbortError" });
  f.input.value = "file";
  f.input.dispatchEvent(new f.window.Event("input"));
  f.run();
  await settle();
  assert.equal(f.status.textContent, "Searching…");
  assert.equal(f.status.classList.contains("error"), false);
  f.finder.dispose();
  f.controller.abort();
  f.dom.window.close();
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
  f.finder.dispose();
  f.controller.abort();
  f.dom.window.close();
});

await test("The finder schedules an observable error when reportError is unavailable", async () => {
  const f = fixture();
  Reflect.deleteProperty(f.window, "reportError");
  f.input.value = "bad";
  f.input.dispatchEvent(new f.window.Event("input"));
  f.run();
  await settle();
  const option = f.results.querySelector("button");
  assert.ok(option);
  option.click();
  await Promise.resolve();
  await Promise.resolve();
  assert.throws(
    () => f.run(),
    (error) => error === f.failure
  );
  f.finder.dispose();
  f.controller.abort();
  f.dom.window.close();
});

await test("The finder rejects a document without the required controls", () => {
  const dom = new JSDOM("");
  const { window } = dom;
  const controller = new window.AbortController();
  assert.throws(
    () =>
      createFileFinder({
        AbortController: window.AbortController,
        clearTimeout: window.clearTimeout.bind(window),
        document: window.document,
        fetch: async () => Response.json({}),
        navigate: async () => {
          throw new Error("unexpected navigation");
        },
        setTimeout: () => 0,
        signal: controller.signal,
      }),
    /requires its document controls/u
  );
  controller.abort();
  dom.window.close();
});

await test("A disposed finder cannot be reopened", () => {
  const f = fixture();
  f.finder.dispose();
  const opener = f.window.document.querySelector("#search-files");
  const dialog = f.window.document.querySelector("dialog");
  assert.ok(opener);
  assert.ok(dialog);
  opener.dispatchEvent(new f.window.Event("click"));
  assert.equal(dialog.open, false);
  f.controller.abort();
  f.dom.window.close();
});

await test("Closing an already closed finder remains harmless", () => {
  const f = fixture();
  f.finder.dispose();
  const close = f.window.document.querySelector("#file-finder-close");
  const dialog = f.window.document.querySelector("dialog");
  assert.ok(close);
  assert.ok(dialog);
  close.dispatchEvent(new f.window.Event("click"));
  assert.equal(dialog.open, false);
  f.controller.abort();
  f.dom.window.close();
});
