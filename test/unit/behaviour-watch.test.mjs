import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { JSDOM } from "jsdom";
import { boot } from "../../web/app.js";

const markup =
  '<header><button id="sidebar-toggle" type="button" aria-controls="sidebar" aria-expanded="true">Hide sidebar</button><b id="workspace"></b><span id="status"></span><button id="search-files" type="button">Search files</button><button id="theme-toggle" type="button">Light mode</button></header><dialog id="file-finder" aria-labelledby="file-finder-title"><h2 id="file-finder-title">Search files</h2><label for="file-finder-query">File name or path</label><input id="file-finder-query" type="search" aria-controls="file-finder-results" /><p id="file-finder-status" role="status"></p><div id="file-finder-results" role="listbox" aria-label="Files"></div><button id="file-finder-close" type="button">Close</button></dialog><div class="layout"><nav id="sidebar"><div id="tree"></div></nav><div id="sidebar-resizer" role="separator" aria-orientation="vertical" aria-controls="sidebar" aria-label="Resize sidebar" aria-valuemin="176" aria-valuemax="640" aria-valuenow="272" tabindex="0"></div><main id="panel"></main></div>';

const base = "http://127.0.0.1:57300/v/token/";

// The viewer's page in a DOM, with its stream, timers, and media viewers recorded so a test can drive them.
function watchFixture({ files = {}, tree = [], selected = "" } = {}) {
  const dom = new JSDOM(markup, {
    url: base + (selected ? `?file=${encodeURIComponent(selected)}` : ""),
  });
  const w = dom.window;
  w.HTMLElement.prototype.scrollIntoView = function () {};
  w.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
    this.querySelector("input")?.focus();
  };
  w.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  w.CSS = { escape: (value) => value };
  w.matchMedia = () => ({ matches: false });
  w.ResizeObserver = class {
    constructor(fn) {
      this.fn = fn;
    }
    observe() {
      this.fn();
    }
    disconnect() {}
  };
  const requests = [];
  const streams = [];
  const delays = [];
  const timers = [];
  const states = [];
  const fixture = { w, requests, streams, delays, timers, states, gate: null };
  const entriesFor = (path) => (typeof tree === "function" ? tree(path) : tree);
  w.fetch = async (route) => {
    requests.push(route);
    const url = new URL(route, w.location.href);
    if (fixture.gate && url.pathname.endsWith("/tree")) await fixture.gate;
    if (url.pathname.endsWith("/info"))
      return { ok: true, json: async () => ({ root: "/synthetic/workspace" }) };
    if (url.pathname.endsWith("/tree")) {
      const entries = entriesFor(url.searchParams.get("path") ?? "");
      return {
        ok: true,
        json: async () => ({
          path: url.searchParams.get("path") ?? "",
          entries,
        }),
      };
    }
    const path = url.searchParams.get("path");
    const result = files[path];
    if (!result) return { ok: false, text: async () => "file is unavailable" };
    return { ok: true, json: async () => result };
  };
  w.EventSource = class {
    constructor(url) {
      this.url = url;
      this.listeners = {};
      streams.push(this);
    }
    addEventListener(name, listener) {
      this.listeners[name] = listener;
    }
    close() {
      this.closed = true;
    }
    async emit(name, data) {
      this.listeners[name]?.({ data });
      await settle();
    }
  };
  w.setTimeout = (fn, ms) => {
    delays.push(ms);
    timers.push(fn);
    return timers.length;
  };
  w.clearTimeout = () => {};
  w.loadMermaid = async () => ({
    default: {
      initialize() {},
      async render() {
        return { svg: "<svg></svg>" };
      },
    },
  });
  w.mediaViewers = (state) => {
    states.push(state);
    return { image() {}, diagram() {}, complete() {}, dispose() {} };
  };
  return fixture;
}

// Yields enough turns for the page's promise chains to run to their next wait.
async function settle() {
  for (let turn = 0; turn < 20; turn += 1) await nextTurn();
}

// The tree-request count for the page, which each refresh makes once.
function treeRequests(fixture) {
  return fixture.requests.filter((route) =>
    new URL(route, base).pathname.endsWith("/tree"),
  ).length;
}

// Records each assignment to an element's scroll position and keeps the value, as a scrolling box would.
function trackScroll(element, value) {
  const sets = [];
  let current = value;
  Object.defineProperty(element, "scrollTop", {
    configurable: true,
    get: () => current,
    set: (next) => {
      sets.push(next);
      current = next;
    },
  });
  return sets;
}

const markdownDocument = {
  path: "doc.md",
  name: "doc.md",
  kind: "markdown",
  html: "<p>Body</p>",
  url: "api/raw?path=doc.md",
};
const pictureDocument = {
  path: "pic.png",
  name: "pic.png",
  kind: "image",
  url: "api/raw?path=pic.png",
};

// @scenario specs/behaviours/file-watching.feature: The page refreshes and shows Live each time its stream opens
test("a stream that opens refreshes the tree and the open file, and the status reads Live", async () => {
  const f = watchFixture({
    files: { "doc.md": markdownDocument },
    selected: "doc.md",
  });
  await boot(f.w);
  const stream = f.streams.at(-1);
  const before = f.requests.length;
  await stream.emit("open");
  const after = f.requests.slice(before).map((route) => new URL(route, base));
  assert.ok(
    after.some((url) => url.pathname.endsWith("/tree")),
    "the tree was not refreshed",
  );
  assert.ok(
    after.some(
      (url) =>
        url.pathname.endsWith("/file") &&
        url.searchParams.get("path") === "doc.md",
    ),
    "the open file was not refreshed",
  );
  assert.equal(f.w.document.querySelector("#status").textContent, "Live");
});

// @scenario specs/behaviours/file-watching.feature: Reconnection waits longer after each failure up to 5 seconds
test("each failed stream waits longer before reconnecting, up to five seconds, and the status reads Reconnecting", async () => {
  const f = watchFixture({ selected: "" });
  await boot(f.w);
  let stream = f.streams.at(-1);
  const waits = [1000, 2000, 4000, 5000, 5000];
  for (const [index, wait] of waits.entries()) {
    const scheduled = f.delays.length;
    await stream.emit("error");
    assert.equal(
      f.delays.length,
      scheduled + 1,
      `failure ${index + 1} schedules one reconnection`,
    );
    assert.equal(
      f.delays.at(-1),
      wait,
      `failure ${index + 1} waits ${wait} ms`,
    );
    assert.equal(
      f.w.document.querySelector("#status").textContent,
      "Reconnecting…",
    );
    f.timers.at(-1)();
    await settle();
    stream = f.streams.at(-1);
  }
});

// @scenario specs/behaviours/file-watching.feature: Changes that arrive during a refresh cause one more refresh
test("changes that arrive during a refresh cause exactly one more refresh after it finishes", async () => {
  const f = watchFixture();
  await boot(f.w);
  const stream = f.streams.at(-1);
  const base0 = treeRequests(f);
  let release;
  f.gate = new Promise((resolve) => {
    release = resolve;
  });
  await stream.emit("change");
  assert.equal(
    treeRequests(f),
    base0 + 1,
    "the first change starts one refresh",
  );
  await stream.emit("change");
  await stream.emit("change");
  assert.equal(
    treeRequests(f),
    base0 + 1,
    "changes during the refresh start none",
  );
  f.gate = null;
  release();
  await settle();
  assert.equal(
    treeRequests(f),
    base0 + 2,
    "one more refresh runs after the first",
  );
  await settle();
  assert.equal(treeRequests(f), base0 + 2, "no further refresh runs");
});

// @scenario specs/behaviours/file-watching.feature: A refresh keeps the place the reader is at
test("a refresh keeps the sidebar scroll position", async () => {
  const f = watchFixture({
    tree: [{ name: "a.md", path: "a.md", kind: "file", size: 1 }],
  });
  await boot(f.w);
  const nav = f.w.document.querySelector("nav");
  const sets = trackScroll(nav, 60);
  await f.streams.at(-1).emit("change");
  assert.equal(nav.scrollTop, 60);
  assert.ok(sets.includes(60), "the sidebar scroll was not restored");
});

// @scenario specs/behaviours/file-watching.feature: A refresh keeps the place the reader is at
test("a refresh keeps the document scroll position", async () => {
  const f = watchFixture({
    files: { "doc.md": markdownDocument },
    selected: "doc.md",
  });
  await boot(f.w);
  const panel = f.w.document.getElementById("panel");
  const sets = trackScroll(panel, 80);
  await f.streams.at(-1).emit("change");
  assert.equal(panel.scrollTop, 80);
  assert.ok(sets.includes(80), "the document scroll was not restored");
});

// @scenario specs/behaviours/file-watching.feature: A refresh keeps the place the reader is at
test("a refresh keeps an image zoom level", async () => {
  const f = watchFixture({
    files: { "pic.png": pictureDocument },
    selected: "pic.png",
  });
  await boot(f.w);
  const [state] = f.states.slice(-1);
  state.items.set("pic.png", { zoom: 2, left: 0, top: 0 });
  await f.streams.at(-1).emit("change");
  const latest = f.states.at(-1);
  assert.equal(latest, state, "the media state was replaced by the refresh");
  assert.equal(latest.items.get("pic.png").zoom, 2);
});

// @scenario specs/behaviours/file-watching.feature: A refresh keeps the place the reader is at
test("a refresh keeps an image in its expanded view", async () => {
  const f = watchFixture({
    files: { "pic.png": pictureDocument },
    selected: "pic.png",
  });
  await boot(f.w);
  const [state] = f.states.slice(-1);
  state.expanded = "pic.png";
  await f.streams.at(-1).emit("change");
  const latest = f.states.at(-1);
  assert.equal(latest, state, "the media state was replaced by the refresh");
  assert.equal(latest.expanded, "pic.png");
});

// @scenario specs/behaviours/file-watching.feature: Expanding a folder or opening a file makes its folder report changes
test("expanding a folder adds it to the stream's watch set and its changes refresh the page", async () => {
  const f = watchFixture({
    tree: (path) =>
      path === ""
        ? [{ name: "docs", path: "docs", kind: "directory", size: 0 }]
        : [],
  });
  await boot(f.w);
  const folder = [...f.w.document.querySelectorAll(".folder")].find(
    (button) => button.textContent === "docs",
  );
  assert.ok(folder, "the docs folder is not in the tree");
  const opened = f.streams.length;
  folder.click();
  await settle();
  assert.ok(
    f.streams.length > opened,
    "expanding the folder did not open a new stream",
  );
  const stream = f.streams.at(-1);
  assert.equal(
    new URL(stream.url, base).searchParams.get("dirs"),
    JSON.stringify(["", "docs"]),
  );
  const refreshed = treeRequests(f);
  await stream.emit("change");
  assert.ok(
    treeRequests(f) > refreshed,
    "a change in the expanded folder did not refresh the page",
  );
});

// @scenario specs/behaviours/file-watching.feature: Expanding a folder or opening a file makes its folder report changes
test("opening a file adds its folder to the stream's watch set and its changes refresh the page", async () => {
  const f = watchFixture({
    files: {
      "reports/notes.md": {
        ...markdownDocument,
        path: "reports/notes.md",
        name: "notes.md",
      },
    },
    selected: "reports/notes.md",
  });
  await boot(f.w);
  const stream = f.streams.at(-1);
  assert.equal(
    new URL(stream.url, base).searchParams.get("path"),
    "reports/notes.md",
  );
  const refreshed = treeRequests(f);
  await stream.emit("change");
  assert.ok(
    treeRequests(f) > refreshed,
    "a change in the opened file's folder did not refresh the page",
  );
});

// @scenario specs/behaviours/file-watching.feature: A watcher failure is shown to the reader and the browser reconnects
test("a watch error shows its message, and the page reconnects after the stream closes", async () => {
  const f = watchFixture({
    files: { "doc.md": markdownDocument },
    selected: "doc.md",
  });
  await boot(f.w);
  const message = "Live update watcher failed; reconnecting";
  const status = () => f.w.document.querySelector("#status").textContent;
  const stream = f.streams.at(-1);
  await stream.emit("watch-error", JSON.stringify({ message }));
  assert.equal(status(), message);
  await stream.emit("error");
  assert.equal(
    status(),
    message,
    "the message stays while the page reconnects",
  );
  assert.equal(f.delays.at(-1), 1000);
  f.timers.at(-1)();
  await settle();
  const reconnected = f.streams.at(-1);
  assert.notEqual(reconnected, stream, "the page did not open a new stream");
  await reconnected.emit("open");
  assert.equal(status(), "Live");
});
