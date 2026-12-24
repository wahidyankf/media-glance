import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { execPath } from "node:process";
import test from "node:test";

await test("The finder fallback surfaces a navigation failure asynchronously", () => {
  const child = `
    import { JSDOM } from "jsdom";
    import { createFileFinder } from "#web/finder.js";
    const dom = new JSDOM('<button id="search-files"></button><dialog id="file-finder"><input id="file-finder-query"><p id="file-finder-status"></p><div id="file-finder-results"></div><button id="file-finder-close"></button></dialog>');
    const { window } = dom;
    const dialog = window.document.querySelector("dialog");
    dialog.showModal = () => { dialog.open = true; };
    dialog.close = () => { dialog.open = false; };
    const controller = new window.AbortController();
    const failure = new Error("fallback failure");
    let scheduled;
    process.once("uncaughtException", (error) => {
      process.stdout.write(error === failure ? "observed" : "wrong error");
      controller.abort();
      dom.window.close();
    });
    createFileFinder({
      document: window.document,
      fetch: async () => Response.json({entries: [{name: "bad", path: "bad"}]}),
      navigate: async () => { throw failure; },
      setTimeout: (handler, delay) => {
        if (delay === 0) setTimeout(handler, 0);
        else scheduled = handler;
        return 1;
      },
      clearTimeout: () => {}, AbortController: window.AbortController, signal: controller.signal,
    });
    window.document.querySelector("#search-files").click();
    const input = window.document.querySelector("input");
    input.value = "bad";
    input.dispatchEvent(new window.Event("input"));
    scheduled();
    await new Promise((resolve) => setImmediate(resolve));
    window.document.querySelector('[role="option"]').click();
  `;
  const output = execFileSync(execPath, ["--input-type=module", "-e", child], { encoding: "utf8" });
  assert.equal(output, "observed");
});
