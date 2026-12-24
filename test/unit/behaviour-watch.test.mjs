import assert from "node:assert/strict";
import test, { afterEach, mock } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { JSDOM } from "jsdom";
import { boot } from "#web/app.js";
import { inOrder, repeatInOrder } from "#test/browser/in-order.mjs";

afterEach(() => {
  mock.reset();
});

/** @this {HTMLDialogElement} */
function showModal() {
  this.open = true;
  this.querySelector("input")?.focus();
}

/** @this {HTMLDialogElement} */
function close() {
  this.open = false;
}

/** @import { MediaState } from "#web/media.js" */

const markup =
  '<header><button id="sidebar-toggle" type="button" aria-controls="sidebar" aria-expanded="true">Hide sidebar</button><b id="workspace"></b><span id="status"></span><button id="search-files" type="button">Search files</button><button id="theme-toggle" type="button">Light mode</button></header><dialog id="file-finder" aria-labelledby="file-finder-title"><h2 id="file-finder-title">Search files</h2><label for="file-finder-query">File name or path</label><input id="file-finder-query" type="search" aria-controls="file-finder-results" /><p id="file-finder-status" role="status"></p><div id="file-finder-results" role="listbox" aria-label="Files"></div><button id="file-finder-close" type="button">Close</button></dialog><div class="layout"><nav id="sidebar"><div id="tree"></div></nav><div id="sidebar-resizer" role="separator" aria-orientation="vertical" aria-controls="sidebar" aria-label="Resize sidebar" aria-valuemin="176" aria-valuemax="640" aria-valuenow="272" tabindex="0"></div><main id="panel"></main></div>';

const SETTLE_TURNS = 20;
const FIRST_RETRY_DELAY_MS = 1000;
const SECOND_RETRY_DELAY_MS = 2000;
const THIRD_RETRY_DELAY_MS = 4000;
const MAX_RETRY_DELAY_MS = 5000;
const EXPECTED_COALESCED_REQUESTS = 2;
const SIDEBAR_SCROLL_INPUT = 60;
const EXPECTED_SIDEBAR_SCROLL = 60;
const DOCUMENT_SCROLL_INPUT = 80;
const EXPECTED_DOCUMENT_SCROLL = 80;
const IMAGE_ZOOM_INPUT = 2;
const EXPECTED_IMAGE_ZOOM = 2;
const EXPECTED_WATCH_ERROR_DELAY_MS = 1000;

const base = "http://127.0.0.1:57300/v/token/";

/** @returns {{matches: boolean}} A non-matching media query. */
const unmatchedMedia = () => ({ matches: false });

/**
 * @param {TimerHandler} handler
 * @returns {handler is () => unknown} Whether the timer handler is callable.
 */
function isTimerCallback(handler) {
  return typeof handler === "function";
}

// The viewer's page in a DOM, with its stream, timers, and media viewers recorded so a test can drive them.
/** Yields enough turns for the page's promise chains to run to their next wait. */
async function settle() {
  await repeatInOrder(SETTLE_TURNS, async () => {
    await nextTurn();
  });
}

/**
 * @param {ResizeObserverCallback} fn - The observer callback the viewer registers.
 * @returns {{disconnect: () => void, fn: ResizeObserverCallback, observe: (target: Element) => void, targets: Set<Element>, unobserve: (target: Element) => void}} The fake observer.
 */
function FakeResizeObserver(fn) {
  /** @type {Set<Element>} */
  const targets = new Set();
  return {
    disconnect() {
      targets.clear();
    },
    fn,
    /** @param {Element} target - The element to watch. */
    observe(target) {
      targets.add(target);
      fn([], this);
    },
    targets,
    /** @param {Element} target - The element to stop watching. */
    unobserve(target) {
      targets.delete(target);
    },
  };
}

/**
 * @typedef {{name: string, path: string, kind: string, size: number}} WatchEntry
 * @typedef {{name: string, path: string, kind: string, url: string, html?: string}} WatchFile
 * @typedef {{url: string, listeners: Map<string, (event: MessageEvent) => void>, closed?: boolean,
 *   addEventListener: (name: string, listener: (event: MessageEvent) => void) => void,
 *   close: () => void, emit: (name: string, data?: string) => Promise<void>}} WatchStream
 * @typedef {ReturnType<typeof import("../../web/media.js").mediaViewers>} WatchMediaViewers
 * @typedef {import("jsdom").DOMWindow & {CSS: Pick<typeof CSS, "escape">,
 *   EventSource: new (url: string) => WatchStream,
 *   mediaViewers: (state: MediaState) => WatchMediaViewers}} WatchWindow
 * @typedef {{w: WatchWindow, requests: string[], streams: WatchStream[], delays: number[],
 *   timers: Array<() => void>, states: MediaState[], gate: Promise<void> | null}} WatchFixture
 * @param {{files?: Record<string, WatchFile>, tree?: WatchEntry[] | ((path: string) => WatchEntry[]), selected?: string}} [options]
 * @returns {WatchFixture} The owned watcher fixture.
 */
function watchFixture({ files = {}, tree = [], selected = "" } = {}) {
  const dom = new JSDOM(markup, {
    url: base + (selected ? `?file=${encodeURIComponent(selected)}` : ""),
  });
  const w = dom.window;
  w.HTMLElement.prototype.scrollIntoView = mock.fn();
  w.HTMLDialogElement.prototype.showModal = showModal;
  w.HTMLDialogElement.prototype.close = close;
  const CSS = {
    /**
     * @param {string} value
     * @returns {string} The unchanged fixture selector.
     */
    escape: (value) => value,
  };
  w.ResizeObserver = FakeResizeObserver;
  /** @type {string[]} */
  const requests = [];
  /** @type {Array<InstanceType<typeof EventSource>>} */
  const streams = [];
  /** @type {number[]} */
  const delays = [];
  /** @type {Array<() => void>} */
  const timers = [];
  /** @type {MediaState[]} */
  const states = [];
  /** @type {Promise<void> | null} */
  let pendingTree = null;
  const fixture = {
    delays,
    get gate() {
      return pendingTree;
    },
    /** @param {Promise<void> | null} value */
    set gate(value) {
      pendingTree = value;
    },
    requests,
    states,
    streams,
    timers,
    w,
  };
  /**
   * @param {string} path
   * @returns {WatchEntry[]} Tree entries at that path.
   */
  const entriesFor = (path) => (typeof tree === "function" ? tree(path) : tree);
  w.fetch = async (route) => {
    let requested;
    if (typeof route === "string") {
      requested = route;
    } else if (route instanceof URL) {
      requested = route.href;
    } else {
      requested = route.url;
    }
    requests.push(requested);
    const url = new URL(requested, w.location.href);
    if (fixture.gate && url.pathname.endsWith("/tree")) {
      await fixture.gate;
    }
    if (url.pathname.endsWith("/info")) {
      return Response.json({ root: "/synthetic/workspace" });
    }
    if (url.pathname.endsWith("/tree")) {
      const entries = entriesFor(url.searchParams.get("path") ?? "");
      return Response.json({
        entries,
        path: url.searchParams.get("path") ?? "",
      });
    }
    const path = url.searchParams.get("path");
    const result = path === null ? undefined : files[path];
    if (!result) {
      return new Response("file is unavailable", { status: 404 });
    }
    return Response.json(result);
  };
  const EventSource = class {
    /** @param {string} url */
    constructor(url) {
      this.url = url;
      /** @type {Map<string, (event: MessageEvent) => void>} */
      this.listeners = new Map();
      streams.push(this);
    }
    /**
     * @param {string} name
     * @param {(event: MessageEvent) => void} listener
     */
    addEventListener(name, listener) {
      this.listeners.set(name, listener);
    }
    close() {
      this.closed = true;
    }
    /**
     * @param {string} name
     * @param {string} [data]
     */
    async emit(name, data) {
      this.listeners.get(name)?.(new w.MessageEvent(name, { data }));
      await settle();
    }
  };
  w.setTimeout = (fn, ms) => {
    if (!isTimerCallback(fn)) {
      throw new TypeError("Expected a timer callback");
    }
    delays.push(ms ?? 0);
    timers.push(() => {
      fn();
    });
    return timers.length;
  };
  w.clearTimeout = mock.fn();
  w.loadMermaid = async () => ({
    default: {
      initialize: mock.fn(),
      async render() {
        return { svg: "<svg></svg>" };
      },
    },
  });
  /**
   * @param {MediaState} state
   * @returns {WatchMediaViewers} The synthetic media viewers.
   */
  const mediaViewers = (state) => {
    states.push(state);
    return { complete: mock.fn(), diagram: mock.fn(), dispose: mock.fn(), image: mock.fn() };
  };
  return Object.assign(fixture, {
    w: Object.assign(w, { CSS, EventSource, matchMedia: unmatchedMedia, mediaViewers }),
  });
}

/**
 * @param {ReturnType<typeof watchFixture>} fixture
 * @returns {NonNullable<ReturnType<typeof watchFixture>["streams"][number]>} The latest live stream.
 */
function latestStream(fixture) {
  const stream = fixture.streams.at(-1);
  assert.ok(stream, "Expected a live stream");
  return stream;
}

/** @param {ReturnType<typeof watchFixture>} fixture */
function runLatestTimer(fixture) {
  const timer = fixture.timers.at(-1);
  assert.ok(timer, "Expected a pending timer");
  timer();
}

/**
 * @param {ReturnType<typeof watchFixture>} fixture
 * @returns {string | null} The visible watch status.
 */
function watchStatus(fixture) {
  const status = fixture.w.document.querySelector("#status");
  assert.ok(status, "Expected a watch status");
  return status.textContent;
}

// The tree-request count for the page, which each refresh makes once.
/**
 * @param {ReturnType<typeof watchFixture>} fixture
 * @returns {number} The number of tree requests.
 */
function treeRequests(fixture) {
  return fixture.requests.filter((route) => new URL(route, base).pathname.endsWith("/tree")).length;
}

// Records each assignment to an element's scroll position and keeps the value, as a scrolling box would.
/**
 * @param {HTMLElement | null} element
 * @param {number} value
 * @returns {number[]} Recorded scroll positions.
 */
function trackScroll(element, value) {
  assert.ok(element, "Expected a scrollable element");
  /** @type {number[]} */
  const sets = [];
  let current = value;
  /** @param {number} next */
  const record = (next) => {
    sets.push(next);
    current = next;
  };
  Object.defineProperty(element, "scrollTop", {
    configurable: true,
    get: () => current,
    set: record,
  });
  return sets;
}

const markdownDocument = {
  html: "<p>Body</p>",
  kind: "markdown",
  name: "doc.md",
  path: "doc.md",
  url: "api/raw?path=doc.md",
};
const pictureDocument = {
  kind: "image",
  name: "pic.png",
  path: "pic.png",
  url: "api/raw?path=pic.png",
};

// @scenario specs/behaviours/file-watching.feature: The page refreshes and shows Live each time its stream opens
void test("a stream that opens refreshes the tree and the open file, and the status reads Live", async () => {
  const f = watchFixture({
    files: { "doc.md": markdownDocument },
    selected: "doc.md",
  });
  await boot(f.w);
  const stream = latestStream(f);
  const before = f.requests.length;
  await stream.emit("open");
  const after = f.requests.slice(before).map((route) => new URL(route, base));
  assert.ok(
    after.some((url) => url.pathname.endsWith("/tree")),
    "the tree was not refreshed"
  );
  assert.ok(
    after.some((url) => url.pathname.endsWith("/file") && url.searchParams.get("path") === "doc.md"),
    "the open file was not refreshed"
  );
  assert.equal(watchStatus(f), "Live");
});

// @scenario specs/behaviours/file-watching.feature: Reconnection waits longer after each failure up to 5 seconds
void test("each failed stream waits longer before reconnecting, up to five seconds, and the status reads Reconnecting", async () => {
  const f = watchFixture({ selected: "" });
  await boot(f.w);
  let stream = latestStream(f);
  const waits = [
    FIRST_RETRY_DELAY_MS,
    SECOND_RETRY_DELAY_MS,
    THIRD_RETRY_DELAY_MS,
    MAX_RETRY_DELAY_MS,
    MAX_RETRY_DELAY_MS,
  ];
  await inOrder([...waits.entries()], async ([index, wait]) => {
    const scheduled = f.delays.length;
    await stream.emit("error");
    assert.equal(f.delays.length, scheduled + 1, `failure ${index + 1} schedules one reconnection`);
    assert.equal(f.delays.at(-1), wait, `failure ${index + 1} waits ${wait} ms`);
    assert.equal(watchStatus(f), "Reconnecting…");
    runLatestTimer(f);
    await settle();
    stream = latestStream(f);
  });
});

// @scenario specs/behaviours/file-watching.feature: Changes that arrive during a refresh cause one more refresh
void test("changes that arrive during a refresh cause exactly one more refresh after it finishes", async () => {
  const f = watchFixture();
  await boot(f.w);
  const stream = latestStream(f);
  const base0 = treeRequests(f);
  /** @type {PromiseWithResolvers<void>} */
  const gate = Promise.withResolvers();
  f.gate = gate.promise;
  await stream.emit("change");
  assert.equal(treeRequests(f), base0 + 1, "the first change starts one refresh");
  await stream.emit("change");
  await stream.emit("change");
  assert.equal(treeRequests(f), base0 + 1, "changes during the refresh start none");
  f.gate = null;
  gate.resolve();
  await settle();
  assert.equal(treeRequests(f), base0 + EXPECTED_COALESCED_REQUESTS, "one more refresh runs after the first");
  await settle();
  assert.equal(treeRequests(f), base0 + EXPECTED_COALESCED_REQUESTS, "no further refresh runs");
});

void test("disposing during a held tree refresh prevents nested requests and preserves the visible tree", async () => {
  const f = watchFixture({
    files: {
      "docs/guide.md": {
        html: "<h1>Guide</h1>",
        kind: "markdown",
        name: "guide.md",
        path: "docs/guide.md",
        url: "api/raw?path=docs/guide.md",
      },
    },
    selected: "docs/guide.md",
    tree: (path) =>
      path === ""
        ? [{ kind: "directory", name: "docs", path: "docs", size: 0 }]
        : [{ kind: "file", name: "guide.md", path: "docs/guide.md", size: 1 }],
  });
  const app = await boot(f.w);
  const tree = f.w.document.querySelector("#tree");
  assert.ok(tree, "Expected the visible tree");
  const originalTree = tree.textContent;
  /** @type {PromiseWithResolvers<void>} */
  const gate = Promise.withResolvers();
  f.gate = gate.promise;
  const requestsBefore = treeRequests(f);
  const pending = app.refresh();
  await settle();
  assert.equal(treeRequests(f), requestsBefore + 1, "the held root request started");
  const requestsAtDispose = treeRequests(f);
  app.dispose();
  f.gate = null;
  gate.resolve();
  await pending;
  assert.equal(treeRequests(f), requestsAtDispose, "disposed refresh must not request nested folders");
  assert.equal(tree.textContent, originalTree, "disposed refresh must not replace the visible tree");
  f.w.close();
});

// @scenario specs/behaviours/file-watching.feature: A refresh keeps the place the reader is at
void test("a refresh keeps the sidebar scroll position", async () => {
  const f = watchFixture({
    tree: [{ kind: "file", name: "a.md", path: "a.md", size: 1 }],
  });
  await boot(f.w);
  const nav = f.w.document.querySelector("nav");
  assert.ok(nav, "Expected the navigation panel");
  const sets = trackScroll(nav, SIDEBAR_SCROLL_INPUT);
  await latestStream(f).emit("change");
  assert.equal(nav.scrollTop, EXPECTED_SIDEBAR_SCROLL);
  assert.ok(sets.includes(EXPECTED_SIDEBAR_SCROLL), "the sidebar scroll was not restored");
});

// @scenario specs/behaviours/file-watching.feature: A refresh keeps the place the reader is at
void test("a refresh keeps the document scroll position", async () => {
  const f = watchFixture({
    files: { "doc.md": markdownDocument },
    selected: "doc.md",
  });
  await boot(f.w);
  const panel = f.w.document.querySelector("#panel");
  assert.ok(panel instanceof f.w.HTMLElement, "Expected the document panel");
  const sets = trackScroll(panel, DOCUMENT_SCROLL_INPUT);
  await latestStream(f).emit("change");
  assert.equal(panel.scrollTop, EXPECTED_DOCUMENT_SCROLL);
  assert.ok(sets.includes(EXPECTED_DOCUMENT_SCROLL), "the document scroll was not restored");
});

// @scenario specs/behaviours/file-watching.feature: A refresh keeps the place the reader is at
void test("a refresh keeps an image zoom level", async () => {
  const f = watchFixture({
    files: { "pic.png": pictureDocument },
    selected: "pic.png",
  });
  await boot(f.w);
  const [state] = f.states.slice(-1);
  assert.ok(state, "Expected media state");
  state.items.set("pic.png", { left: 0, top: 0, zoom: IMAGE_ZOOM_INPUT });
  await latestStream(f).emit("change");
  const latest = f.states.at(-1);
  assert.ok(latest, "Expected refreshed media state");
  assert.equal(latest, state, "the media state was replaced by the refresh");
  const saved = latest.items.get("pic.png");
  assert.ok(saved, "Expected saved image state");
  assert.equal(saved.zoom, EXPECTED_IMAGE_ZOOM);
});

// @scenario specs/behaviours/file-watching.feature: A refresh keeps the place the reader is at
void test("a refresh keeps an image in its expanded view", async () => {
  const f = watchFixture({
    files: { "pic.png": pictureDocument },
    selected: "pic.png",
  });
  await boot(f.w);
  const [state] = f.states.slice(-1);
  assert.ok(state, "Expected media state");
  state.expanded = "pic.png";
  await latestStream(f).emit("change");
  const latest = f.states.at(-1);
  assert.ok(latest, "Expected refreshed media state");
  assert.equal(latest, state, "the media state was replaced by the refresh");
  assert.equal(latest.expanded, "pic.png");
});

// @scenario specs/behaviours/file-watching.feature: Expanding a folder or opening a file makes its folder report changes
void test("expanding a folder adds it to the stream's watch set and its changes refresh the page", async () => {
  const f = watchFixture({
    tree: (path) => (path === "" ? [{ kind: "directory", name: "docs", path: "docs", size: 0 }] : []),
  });
  await boot(f.w);
  const folder = [...f.w.document.querySelectorAll(".folder")].find((button) => button.textContent === "docs");
  assert.ok(folder instanceof f.w.HTMLButtonElement, "the docs folder is not in the tree");
  const opened = f.streams.length;
  folder.click();
  await settle();
  assert.ok(f.streams.length > opened, "expanding the folder did not open a new stream");
  const stream = latestStream(f);
  assert.equal(new URL(stream.url, base).searchParams.get("dirs"), JSON.stringify(["", "docs"]));
  const refreshed = treeRequests(f);
  await stream.emit("change");
  assert.ok(treeRequests(f) > refreshed, "a change in the expanded folder did not refresh the page");
});

// @scenario specs/behaviours/file-watching.feature: Expanding a folder or opening a file makes its folder report changes
void test("opening a file adds its folder to the stream's watch set and its changes refresh the page", async () => {
  const f = watchFixture({
    files: {
      "reports/notes.md": {
        ...markdownDocument,
        name: "notes.md",
        path: "reports/notes.md",
      },
    },
    selected: "reports/notes.md",
  });
  await boot(f.w);
  const stream = latestStream(f);
  assert.equal(new URL(stream.url, base).searchParams.get("path"), "reports/notes.md");
  const refreshed = treeRequests(f);
  await stream.emit("change");
  assert.ok(treeRequests(f) > refreshed, "a change in the opened file's folder did not refresh the page");
});

// @scenario specs/behaviours/file-watching.feature: A watcher failure is shown to the reader and the browser reconnects
void test("a watch error shows its message, and the page reconnects after the stream closes", async () => {
  const f = watchFixture({
    files: { "doc.md": markdownDocument },
    selected: "doc.md",
  });
  await boot(f.w);
  const message = "Live update watcher failed; reconnecting";
  const status = () => watchStatus(f);
  const stream = latestStream(f);
  await stream.emit("watch-error", JSON.stringify({ message }));
  assert.equal(status(), message);
  await stream.emit("error");
  assert.equal(status(), message, "the message stays while the page reconnects");
  assert.equal(f.delays.at(-1), EXPECTED_WATCH_ERROR_DELAY_MS);
  runLatestTimer(f);
  await settle();
  const reconnected = latestStream(f);
  assert.notEqual(reconnected, stream, "the page did not open a new stream");
  await reconnected.emit("open");
  assert.equal(status(), "Live");
});
