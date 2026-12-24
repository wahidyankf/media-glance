// Shared jsdom boundary for the behaviour bindings of the file finder, file history and media viewer.
import { JSDOM } from "jsdom";
import assert from "node:assert/strict";
import { afterEach, mock } from "node:test";
import { inOrder } from "#test/browser/in-order.mjs";
import { fakeResizeObserver } from "./fake-resize-observer.mjs";
import { drainMicrotasks } from "./microtasks.mjs";

export { boot } from "#web/app.js";

afterEach(() => {
  mock.reset();
});

const DEFAULT_MEDIA_HEIGHT = 300;
const DEFAULT_MEDIA_WIDTH = 400;
const MEDIA_VIEWPORT_SIZE = 1000;
const SETTLE_MICROTASK_TURNS = 100;

/** @import { DOMWindow } from "jsdom" */

const markup =
  '<header><button id="sidebar-toggle" type="button" aria-controls="sidebar" aria-expanded="true">Hide sidebar</button><b id="workspace"></b><span id="status"></span><button id="search-files" type="button">Search files</button><button id="theme-toggle" type="button">Light mode</button></header><dialog id="file-finder" aria-labelledby="file-finder-title"><h2 id="file-finder-title">Search files</h2><label for="file-finder-query">File name or path</label><input id="file-finder-query" type="search" aria-controls="file-finder-results" /><p id="file-finder-status" role="status"></p><div id="file-finder-results" role="listbox" aria-label="Files"></div><button id="file-finder-close" type="button">Close</button></dialog><div class="layout"><nav id="sidebar"><div id="tree"></div></nav><div id="sidebar-resizer" role="separator" aria-orientation="vertical" aria-controls="sidebar" aria-label="Resize sidebar" aria-valuemin="176" aria-valuemax="640" aria-valuenow="272" tabindex="0"></div><main id="panel"></main></div>';
export function settle() {
  // The viewer runs its events on promise chains, not timers, so yielding a fixed number of turns drains them.
  return drainMicrotasks(SETTLE_MICROTASK_TURNS);
}

/**
 * @param {unknown} value
 * @returns {value is () => void} Whether the fixture received a timer callback.
 */
function isTimerCallback(value) {
  return typeof value === "function";
}

/** @type {import("#web/app.js").AppHost["CSS"]} */
const CSS = { escape: (value) => value };

/** @type {import("#web/app.js").AppHost["matchMedia"]} */
const matchMedia = () => ({ matches: false });

/** @this {HTMLDialogElement} */
function showModal() {
  this.open = true;
  this.querySelector("input")?.focus();
}

/** @this {HTMLDialogElement} */
function closeDialog() {
  this.open = false;
}

/**
 * @param {Array<{name: string, path: string}>} entries
 * @param {boolean} incomplete
 * @returns {Response} The synthetic search response.
 */
export function searchResponse(entries, incomplete = false) {
  return Object.assign(new Response(null), { json: async () => ({ entries, incomplete }) });
}

/**
 * @param {URL} url - The request address.
 * @param {string} path - The file the request names.
 * @param {Record<string, Record<string, unknown> | Error | (() => Promise<Response>)>} files - The synthetic files.
 * @param {{tree?: unknown[]}} options - The fixture options.
 * @returns {Record<string, unknown> | Error | (() => Promise<Response>) | undefined} The answer for the request.
 */
function viewerAnswer(url, path, files, options) {
  if (url.pathname.endsWith("/info")) {
    return { root: "/synthetic/workspace" };
  }
  if (url.pathname.endsWith("/tree")) {
    return { entries: options.tree ?? [] };
  }
  return files[path];
}

/**
 * @typedef {object} BehaviourViewer
 * @property {() => Promise<void>} advanceTimers - Runs each pending timer, one after another.
 * @property {() => void} close - Closes the jsdom window.
 * @property {number[]} delays - The delay of each scheduled timer.
 * @property {number} disconnects - How many observers have disconnected.
 * @property {JSDOM} dom - The jsdom instance.
 * @property {Record<string, Record<string, unknown> | Error | (() => Promise<Response>)>} files - The synthetic files.
 * @property {string[]} requests - Every request the viewer made, in order.
 * @property {WeakSet<HTMLElement>} revealed - Elements the viewer scrolled into view.
 * @property {Array<{url: string, listeners: Map<string, (event: MessageEvent) => void>, closed: boolean, addEventListener: (name: string, listener: (event: MessageEvent) => void) => void, close: () => void}>} streams - Every event stream the viewer opened.
 * @property {Array<() => void>} timers - The pending timer callbacks.
 * @property {DOMWindow & {CSS: {escape: (value: string) => string}, EventSource: new (url: string) => {url: string, listeners: Map<string, (event: MessageEvent) => void>, closed: boolean, addEventListener: (name: string, listener: (event: MessageEvent) => void) => void, close: () => void}, ResizeObserver: ReturnType<typeof fakeResizeObserver>, matchMedia: (query: string) => {matches: boolean}}} w - The window, with the fixture's browser doubles installed.
 */

/**
 * @param {Record<string, Record<string, unknown> | Error | (() => Promise<Response>)>} [files]
 * @param {{url?: string, tree?: unknown[], search?: (url: URL) => Response | Promise<Response>}} [options]
 * @returns {BehaviourViewer} The synthetic viewer and its observation state.
 */
export function behaviourViewer(files = {}, options = {}) {
  const dom = new JSDOM(markup, {
    url: options.url ?? "http://127.0.0.1:57300/v/token/?file=doc.md",
  });
  const w = dom.window;
  /** @type {string[]} */
  const requests = [];
  /** @type {BehaviourViewer["streams"]} */
  const streams = [];
  /** @type {Array<() => void>} */
  const timers = [];
  /** @type {number[]} */
  const delays = [];
  /** @type {WeakSet<HTMLElement>} */
  const revealed = new WeakSet();
  let disconnects = 0;
  w.HTMLElement.prototype.scrollIntoView = function scrollIntoView() {
    revealed.add(this);
  };
  w.HTMLDialogElement.prototype.showModal = showModal;
  w.HTMLDialogElement.prototype.close = closeDialog;
  const ResizeObserver = fakeResizeObserver(() => {
    disconnects += 1;
  });
  w.fetch = async (route) => {
    assert.ok(typeof route === "string", "Viewer requests use string routes");
    requests.push(route);
    const url = new URL(route, w.location.href);
    if (url.pathname.endsWith("/search")) {
      return options.search ? options.search(url) : searchResponse([]);
    }
    const path = url.searchParams.get("path") ?? "";
    const result = viewerAnswer(url, path, files, options);
    if (result instanceof Error) {
      return new Response(result.message, { status: 500 });
    }
    if (typeof result === "function") {
      const response = await result();
      assert.ok(response instanceof Response);
      return response;
    }
    return Object.assign(new Response(null), { json: () => Promise.resolve(result) });
  };
  const EventSource = class {
    /** @param {string} url */
    constructor(url) {
      this.url = url;
      /** @type {Map<string, (event: MessageEvent) => void>} */
      this.listeners = new Map();
      this.closed = false;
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
  };
  w.setTimeout = (callback, ms) => {
    assert.ok(isTimerCallback(callback), "Viewer timers use callbacks");
    timers.push(callback);
    delays.push(ms ?? 0);
    return timers.length;
  };
  w.clearTimeout = mock.fn();
  return {
    async advanceTimers() {
      await inOrder(timers.splice(0), async (timer) => {
        timer();
        await settle();
      });
    },
    close() {
      dom.window.close();
    },
    delays,
    get disconnects() {
      return disconnects;
    },
    dom,
    files,
    requests,
    revealed,
    streams,
    timers,
    w: Object.assign(w, { CSS, EventSource, ResizeObserver, matchMedia }),
  };
}

/**
 * @param {string[]} paths
 * @returns {Array<{name: string, path: string}>} Entries for the given paths.
 */
export function fileEntries(paths) {
  return paths.map((path) => ({ name: path.slice(path.lastIndexOf("/") + 1), path }));
}

/**
 * @param {DOMWindow} w
 * @param {KeyboardEventInit} init
 * @returns {KeyboardEvent} The synthetic keyboard event.
 */
export function keyboard(w, init) {
  return new w.KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    key: "b",
    ...init,
  });
}

/**
 * @param {ReturnType<typeof behaviourViewer>} f
 * @param {KeyboardEventInit} init
 * @param {EventTarget} target
 * @returns {Promise<KeyboardEvent>} The dispatched event.
 */
export async function pressKey(f, init, target = f.w.document) {
  const event = keyboard(f.w, init);
  target.dispatchEvent(event);
  await settle();
  return event;
}

/**
 * @param {DOMWindow} w
 * @param {string} platform
 */
export function setPlatform(w, platform) {
  Object.defineProperty(w.navigator, "platform", { value: platform });
}

/**
 * @param {DOMWindow} w
 * @param {number} width
 * @param {number} height
 */
export function setViewport(w, width, height) {
  Object.defineProperty(w, "innerHeight", { configurable: true, value: height, writable: true });
  Object.defineProperty(w.HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get: () => width,
  });
  Object.defineProperty(w.HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get: () => height,
  });
}

/**
 * @param {ReturnType<typeof behaviourViewer>} f
 * @returns {string | null} The open file title.
 */
export function openedFile(f) {
  const title = f.w.document.querySelector(".file-title");
  if (!title) {
    throw new Error("Expected an open file title");
  }
  return title.textContent;
}

/**
 * @param {string} path
 * @param {string} html
 * @returns {{path: string, kind: string, html: string, url: string}} The markdown file.
 */
export function markdownFile(path, html = `<p>Body of ${path}</p>`) {
  return { html, kind: "markdown", path, url: `api/raw?path=${path}` };
}

/**
 * @param {string} path
 * @param {string} kind
 * @returns {{path: string, kind: string, name: string, url: string}} The standalone file.
 */
export function standaloneFile(path, kind) {
  return { kind, name: path, path, url: `api/raw?path=${path}` };
}

export function deferred() {
  /** @type {PromiseWithResolvers<ReturnType<typeof searchResponse>>} */
  const gate = Promise.withResolvers();
  return { release: gate.resolve, response: gate.promise };
}

export function mediaFixture({ alt = "Example", width = DEFAULT_MEDIA_WIDTH, height = DEFAULT_MEDIA_HEIGHT } = {}) {
  const f = behaviourViewer({});
  const image = f.w.document.createElement("img");
  image.src = `api/raw?path=${alt}&revision=2`;
  image.alt = alt;
  Object.defineProperties(image, {
    complete: { value: true },
    naturalHeight: { value: height },
    naturalWidth: { value: width },
  });
  const panel = f.w.document.querySelector("#panel");
  if (!panel) {
    throw new Error("Expected the viewer panel");
  }
  panel.append(image);
  setViewport(f.w, MEDIA_VIEWPORT_SIZE, MEDIA_VIEWPORT_SIZE);
  return { ...f, image };
}
