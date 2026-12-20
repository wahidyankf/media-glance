import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { runCli } from "../../scripts/cli.mjs";
import { mediaViewers } from "#web/media.js";

class StubEventSource {
  addEventListener() {}
  close() {}
}

test("browser module entry initializes and releases the native window controller", async () => {
  const dom = new JSDOM(
    '<button id="sidebar-toggle" type="button" aria-controls="sidebar" aria-expanded="true">Hide sidebar</button><b id="workspace"></b><span id="status"></span><button id="theme-toggle" type="button">Light mode</button><button id="search-files" type="button">Search files</button><dialog id="file-finder"><input id="file-finder-query"><p id="file-finder-status"></p><div id="file-finder-results"></div><button id="file-finder-close" type="button">Close</button></dialog><div class="layout"><nav id="sidebar"><div id="tree"></div></nav><div id="sidebar-resizer" role="separator" aria-orientation="vertical" aria-controls="sidebar" aria-label="Resize sidebar" aria-valuemin="176" aria-valuemax="640" aria-valuenow="272" tabindex="0"></div><main id="panel"></main></div>',
    { url: "http://127.0.0.1:57300/v/token/" }
  );
  const w = dom.window;
  w.matchMedia = () => ({ matches: false });
  w.fetch = async (route) => ({
    ok: true,
    json: async () => (route === "api/info" ? { root: "/fixture" } : { entries: [] }),
  });
  w.EventSource = StubEventSource;
  try {
    const { start } = await import("../../web/start.js");
    await start(w);
    assert.match(w.document.querySelector("#panel").textContent, /Choose a file/);
    w.dispatchEvent(new w.Event("pagehide"));
  } finally {
    dom.window.close();
  }
});

test("CLI invalid usage produces failure status and diagnostic", () => {
  const messages = [];
  const code = runCli([], "/repo", (value) => messages.push(value));
  assert.equal(code, 1);
  assert.match(messages[0], /Usage/);
});

await test("viewer reports a missing required control before starting", async () => {
  const dom = new JSDOM("", { url: "http://127.0.0.1:57300/v/token/" });
  try {
    const { boot } = await import("#web/app.js");
    const host = Object.assign(dom.window, {
      CSS: { escape: String },
      EventSource: StubEventSource,
      mediaViewers,
    });
    await assert.rejects(boot(host), /Missing required viewer element: #tree/u);
  } finally {
    dom.window.close();
  }
});
