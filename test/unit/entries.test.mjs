import assert from "node:assert/strict";
import test, { afterEach, mock } from "node:test";
import { PassThrough } from "node:stream";
import { JSDOM } from "jsdom";
import { runCli, runCliEntry } from "#scripts/cli.mjs";
import { mediaViewers } from "#web/media.js";

afterEach(() => {
  mock.reset();
});

/** @type {import("#web/app.js").AppHost["matchMedia"]} */
const fixtureMatchMedia = () => ({ matches: false });
/** @type {import("#web/app.js").AppHost["fetch"]} */
const fixtureFetch = async (route) => Response.json(route === "api/info" ? { root: "/fixture" } : { entries: [] });

class StubEventSource {
  addEventListener = mock.fn();
  close = mock.fn();
}

/**
 * @returns {{dom: JSDOM, host: import("#web/app.js").AppHost}} A window holding the viewer page, with stub services.
 */
function viewerPage() {
  const dom = new JSDOM(
    '<button id="sidebar-toggle" type="button" aria-controls="sidebar" aria-expanded="true">Hide sidebar</button><b id="workspace"></b><span id="status"></span><button id="theme-toggle" type="button">Light mode</button><button id="search-files" type="button">Search files</button><dialog id="file-finder"><input id="file-finder-query"><p id="file-finder-status"></p><div id="file-finder-results"></div><button id="file-finder-close" type="button">Close</button></dialog><div class="layout"><nav id="sidebar"><div id="tree"></div></nav><div id="sidebar-resizer" role="separator" aria-orientation="vertical" aria-controls="sidebar" aria-label="Resize sidebar" aria-valuemin="176" aria-valuemax="640" aria-valuenow="272" tabindex="0"></div><main id="panel"></main></div>',
    { url: "http://127.0.0.1:57300/v/token/" }
  );
  const host = Object.assign(dom.window, {
    CSS: { escape: String },
    EventSource: StubEventSource,
    fetch: fixtureFetch,
    matchMedia: fixtureMatchMedia,
    mediaViewers,
  });
  return { dom, host };
}

void test("browser module entry initializes and releases the native window controller", async () => {
  const { dom, host } = viewerPage();
  const w = dom.window;
  try {
    const { start } = await import("#web/start.js");
    await start(host);
    const panel = w.document.querySelector("#panel");
    assert.ok(panel);
    assert.match(panel.textContent, /Choose a file/u);
    w.dispatchEvent(new w.Event("pagehide"));
  } finally {
    dom.window.close();
  }
});

void test("browser module entry starts the viewer by itself once a window exists", async () => {
  const { dom, host } = viewerPage();
  Object.assign(globalThis, { window: host });
  try {
    // The query makes a fresh module instance, so its start-up statement runs again.
    await import(new URL("../../web/start.js?own-window", import.meta.url).href);
    const panel = dom.window.document.querySelector("#panel");
    assert.ok(panel);
    assert.match(panel.textContent, /Choose a file/u);
    dom.window.dispatchEvent(new dom.window.Event("pagehide"));
  } finally {
    Reflect.deleteProperty(globalThis, "window");
    dom.window.close();
  }
});

void test("CLI invalid usage produces failure status and diagnostic", () => {
  /** @type {unknown[]} */
  const messages = [];
  const code = runCli([], "/repo", (value) => messages.push(value));
  assert.equal(code, 1);
  const [message] = messages;
  assert.ok(typeof message === "string");
  assert.match(message, /Usage/u);
});

void test("CLI entry dispatches arguments after the executable and reports the diagnostic through its error stream", () => {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  stdout.setEncoding("utf8");
  stderr.setEncoding("utf8");
  const code = runCliEntry(["node", "scripts/cli.mjs", "invalid-command"], stdout, stderr);
  /** @type {unknown} */
  const output = stdout.read();
  /** @type {unknown} */
  const diagnostic = stderr.read();
  assert.equal(code, 1);
  assert.equal(output, null);
  assert.equal(diagnostic, "Unknown command: invalid-command\n");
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
