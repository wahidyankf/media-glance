import assert from "node:assert/strict";
import test, { afterEach, mock } from "node:test";
import { JSDOM } from "jsdom";
import { boot, checkedFileResponse, checkedTreeEntry } from "#web/app.js";
import { drainMicrotasks } from "./microtasks.mjs";

afterEach(() => {
  mock.reset();
});

const DEFAULT_TEST_WINDOW_WIDTH = 1024;
const DOCUMENT_SCROLL_POSITION = 120;
const DRAGGED_SIDEBAR_WIDTH = 322;
const INITIAL_SIDEBAR_WIDTH = 272;
const NARROW_LAYOUT_BREAKPOINT = 700;
const SHELL_SETTLE_MICROTASK_TURNS = 300;
const SIDEBAR_SCROLL_POSITION = 80;

/** @this {HTMLDialogElement} */
function showModal() {
  this.open = true;
}

/** @this {HTMLDialogElement} */
function close() {
  this.open = false;
}

/** @import { DOMWindow } from "jsdom" */

const behaviourShellMarkup =
  '<header><button id="sidebar-toggle" type="button" aria-controls="sidebar" aria-expanded="true">Hide sidebar</button><strong id="workspace"></strong><span id="status" role="status">Connecting…</span><button id="search-files" type="button">Search files</button><button id="theme-toggle" type="button">Light mode</button></header><dialog id="file-finder" aria-labelledby="file-finder-title"><h2 id="file-finder-title">Search files</h2><label for="file-finder-query">File name or path</label><input id="file-finder-query" type="search" aria-controls="file-finder-results" /><p id="file-finder-status" role="status"></p><div id="file-finder-results" role="listbox" aria-label="Files"></div><button id="file-finder-close" type="button">Close</button></dialog><div class="layout"><nav id="sidebar"><div id="tree"></div></nav><div id="sidebar-resizer" role="separator" aria-orientation="vertical" aria-controls="sidebar" aria-label="Resize sidebar" aria-valuemin="176" aria-valuemax="640" aria-valuenow="272" tabindex="0"></div><main id="panel"></main></div>';

/**
 * @template T - Required fixture value.
 * @param {T | null | undefined} value
 * @returns {T} The value once present.
 */
function requiredValue(value) {
  assert.ok(value !== null && value !== undefined, "Expected fixture value");
  return value;
}

/**
 * @param {DOMWindow} w
 * @param {string} selector
 * @returns {HTMLElement} The required fixture element.
 */
function requiredHtmlElement(w, selector) {
  const element = w.document.querySelector(selector);
  assert.ok(element instanceof w.HTMLElement, "Expected fixture HTML element");
  return element;
}

/**
 * @param {unknown} value
 * @returns {Response} The fixture response preserves even missing payloads.
 */
function jsonResponse(value) {
  return Object.assign(new Response(null), { json: () => Promise.resolve(value) });
}

/**
 * @returns {Promise<void>} Settles once the viewer has run its pending promise chains.
 */
function behaviourShellSettle() {
  return drainMicrotasks(SHELL_SETTLE_MICROTASK_TURNS);
}

/**
 * @param {string} query - The media query the viewer asks about.
 * @param {boolean} dark - Whether the system prefers dark.
 * @param {number} width - The window width in pixels.
 * @returns {boolean} Whether the query matches.
 */
function matchesQuery(query, dark, width) {
  if (query === "(prefers-color-scheme: dark)") {
    return dark;
  }
  if (query === "(max-width: 700px)") {
    return width <= NARROW_LAYOUT_BREAKPOINT;
  }
  return false;
}

/**
 * @param {RequestInfo | URL} route - The request target.
 * @returns {string} The address the request names.
 */
function requestedAddress(route) {
  if (typeof route === "string") {
    return route;
  }
  return route instanceof URL ? route.href : route.url;
}

// A jsdom window with the viewer markup and injected doubles for every browser
// boundary the viewer reads: network, live stream, timers, Mermaid and media.
/**
 * @typedef {{name: string, path: string, kind: string}} TreeEntry
 * @typedef {{path: string, kind: string, html: string, url: string}} MarkdownFile
 * @param {{url?: string, root?: string, files?: Record<string, MarkdownFile | Error>,
 *   tree?: TreeEntry[] | ((path: string | null) => TreeEntry[]), info?: {error: string},
 *   width?: number, platform?: string, dark?: boolean, storage?: Record<string, string>}} [options]
 * @returns {{close: () => void, mediaCalls: {image: number}, mediaStates: import("../../web/media.js").MediaState[], mermaidOptions: Array<{theme?: string, themeVariables?: {textColor?: string, primaryTextColor?: string}}>, mermaidRenders: string[], requests: string[], revealed: WeakSet<HTMLElement>, streams: Array<{url: string, listeners: Map<string, (event: MessageEvent) => void>, closed: boolean, addEventListener: (name: string, listener: (event: MessageEvent) => void) => void, close: () => void, emit: (name: string, data?: string) => Promise<void>}>, w: DOMWindow & {CSS: import("../../web/app.js").AppHost["CSS"], EventSource: import("../../web/app.js").AppHost["EventSource"], matchMedia: import("../../web/app.js").AppHost["matchMedia"], mediaViewers: NonNullable<import("../../web/app.js").AppHost["mediaViewers"]>}}} The synthetic window and its observation state.
 */
function behaviourShellWindow({
  url = "http://127.0.0.1:57300/v/token/",
  root = "/synthetic/workspace",
  files = {},
  tree = [],
  info,
  width = DEFAULT_TEST_WINDOW_WIDTH,
  platform = "Linux x86_64",
  dark = false,
  storage = {},
} = {}) {
  const dom = new JSDOM(behaviourShellMarkup, { url });
  const w = dom.window;
  /** @type {WeakSet<HTMLElement>} */
  const revealed = new WeakSet();
  w.HTMLElement.prototype.scrollIntoView = function scrollIntoView() {
    revealed.add(this);
  };
  w.HTMLElement.prototype.setPointerCapture = mock.fn();
  w.HTMLElement.prototype.releasePointerCapture = mock.fn();
  w.HTMLDialogElement.prototype.showModal = showModal;
  w.HTMLDialogElement.prototype.close = close;
  /** @type {import("../../web/app.js").AppHost["CSS"]} */
  const CSS = { escape: (value) => value };
  Object.defineProperty(w, "innerWidth", { value: width });
  w.document.documentElement.style.fontSize = "16px";
  Object.defineProperty(w.navigator, "platform", { value: platform });
  /** @type {import("../../web/app.js").AppHost["matchMedia"]} */
  const matchMedia = (query) => ({ matches: matchesQuery(query, dark, width) });
  for (const [key, value] of Object.entries(storage)) {
    w.localStorage.setItem(key, value);
  }

  /** @type {string[]} */
  const requests = [];
  w.fetch = async (route) => {
    const requested = requestedAddress(route);
    requests.push(requested);
    const address = new URL(requested, w.location.href);
    if (address.pathname.endsWith("/info")) {
      if (info?.error) {
        return new Response(info.error, { status: 500 });
      }
      return jsonResponse({ root });
    }
    if (address.pathname.endsWith("/tree")) {
      const path = address.searchParams.get("path");
      const entries = typeof tree === "function" ? tree(path) : tree;
      return jsonResponse({ entries });
    }
    const path = address.searchParams.get("path");
    const result = path === null ? undefined : files[path];
    if (result instanceof Error) {
      return new Response(result.message, { status: 500 });
    }
    return jsonResponse(result);
  };

  /** @type {InstanceType<typeof EventSource>[]} */
  const streams = [];
  const EventSource = class {
    /** @param {string} address */
    constructor(address) {
      this.url = address;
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
    /**
     * @param {string} name
     * @param {string} [data]
     */
    async emit(name, data) {
      this.listeners.get(name)?.(new w.MessageEvent(name, { data }));
      await behaviourShellSettle();
    }
  };
  const timers = [];
  w.setTimeout = (timer) => {
    timers.push(timer);
    return timers.length;
  };
  w.clearTimeout = mock.fn();

  /** @type {Array<{theme?: string, themeVariables?: {textColor?: string, primaryTextColor?: string}}>} */
  const mermaidOptions = [];
  /** @type {string[]} */
  const mermaidRenders = [];
  /** @type {NonNullable<import("../../web/app.js").AppHost["loadMermaid"]>} */
  w.loadMermaid = async () => ({
    default: {
      initialize(options) {
        mermaidOptions.push(options);
      },
      async render(id, source) {
        mermaidRenders.push(source);
        return { svg: '<svg viewBox="0 0 100 100"></svg>' };
      },
    },
  });

  /** @type {import("../../web/media.js").MediaState[]} */
  const mediaStates = [];
  const mediaCalls = { image: 0 };
  /** @type {NonNullable<import("../../web/app.js").AppHost["mediaViewers"]>} */
  const mediaViewers = (state) => {
    mediaStates.push(state);
    return {
      complete: mock.fn(),
      diagram: mock.fn(),
      dispose: mock.fn(),
      image() {
        mediaCalls.image += 1;
      },
    };
  };

  return {
    close: () => dom.window.close(),
    mediaCalls,
    mediaStates,
    mermaidOptions,
    mermaidRenders,
    requests,
    revealed,
    streams,
    w: Object.assign(w, { CSS, EventSource, matchMedia, mediaViewers }),
  };
}

/**
 * @param {DOMWindow} w
 * @param {KeyboardEventInit} init
 * @returns {KeyboardEvent} The synthetic keyboard event.
 */
function behaviourShellKey(w, init) {
  return new w.KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    key: "b",
    ...init,
  });
}

/**
 * @param {DOMWindow} w
 * @param {string} type
 * @param {number} clientX
 * @returns {Event & {button: number, clientX: number, isPrimary: boolean, pointerId: number}} The synthetic pointer event.
 */
function behaviourShellPointer(w, type, clientX) {
  const event = new w.Event(type, { bubbles: true, cancelable: true });
  return Object.assign(event, { button: 0, clientX, isPrimary: true, pointerId: 7 });
}

/**
 * @param {DOMWindow} w
 * @param {Element | null} handle
 * @param {number} from
 * @param {number} to
 */
function behaviourShellDrag(w, handle, from, to) {
  assert.ok(handle, "Expected sidebar resize handle");
  handle.dispatchEvent(behaviourShellPointer(w, "pointerdown", from));
  handle.dispatchEvent(behaviourShellPointer(w, "pointermove", to));
  handle.dispatchEvent(behaviourShellPointer(w, "pointerup", to));
}

/**
 * @param {DOMWindow} w
 * @returns {string} The saved sidebar width.
 */
function behaviourShellWidth(w) {
  const layout = w.document.querySelector(".layout");
  assert.ok(layout instanceof w.HTMLElement, "Expected sidebar layout");
  return layout.style.getPropertyValue("--sidebar-width");
}

/**
 * @param {string} html
 * @returns {MarkdownFile} The markdown document fixture.
 */
const behaviourShellMarkdown = (html) => ({
  html,
  kind: "markdown",
  path: "doc.md",
  url: "api/raw?path=doc.md",
});

// @scenario specs/behaviours/viewer-shell.feature: The page title names the workspace folder after the first load
void test("behaviour viewer shell: the page title names the workspace folder after the first load", async () => {
  const f = behaviourShellWindow({ root: "/work/docs-site" });
  const app = await boot(f.w);
  assert.equal(f.w.document.title, "docs-site · Workspace media");
  app.dispose();
  f.close();
});

// @scenario specs/behaviours/viewer-shell.feature: The header shows the folder name and not the full path
void test("behaviour viewer shell: the header shows the folder name and not the full path", async () => {
  const f = behaviourShellWindow({ root: "/work/docs-site" });
  const app = await boot(f.w);
  const header = requiredValue(f.w.document.querySelector("header")).textContent;
  assert.equal(requiredHtmlElement(f.w, "#workspace").textContent, "docs-site");
  assert.ok(header.includes("docs-site"));
  assert.ok(!header.includes("/work/docs-site"));
  app.dispose();
  f.close();
});

// @scenario specs/behaviours/viewer-shell.feature: The status reads the connection state of the page
void test("behaviour viewer shell: the status reads Connecting until the event stream opens, then Live", async () => {
  const f = behaviourShellWindow();
  const status = requiredHtmlElement(f.w, "#status");
  const app = await boot(f.w);
  assert.equal(status.textContent, "Connecting…");
  await requiredValue(f.streams[0]).emit("open");
  assert.equal(status.textContent, "Live");
  app.dispose();
  f.close();
});

// @scenario specs/behaviours/viewer-shell.feature: The status reads Unavailable when the workspace info cannot be loaded
void test("behaviour viewer shell: the status reads Unavailable and the panel shows the failure in the error style", async () => {
  const f = behaviourShellWindow({ info: { error: "workspace info failed" } });
  const app = await boot(f.w);
  assert.equal(requiredHtmlElement(f.w, "#status").textContent, "Unavailable");
  const failure = requiredValue(f.w.document.querySelector("#panel p"));
  assert.equal(failure.textContent, "workspace info failed");
  assert.equal(failure.className, "error");
  app.dispose();
  f.close();
});

void test("viewer reports an unavailable workspace when its label element is missing", async () => {
  const f = behaviourShellWindow();
  requiredValue(f.w.document.querySelector("#workspace")).remove();
  const app = await boot(f.w);
  assert.equal(requiredValue(f.w.document.querySelector("#status")).textContent, "Unavailable");
  assert.match(requiredValue(f.w.document.querySelector("#panel")).textContent, /Viewer workspace label is missing/u);
  app.dispose();
  f.close();
});

void test("disposing during a failed startup does not show a stale error or subscribe", async () => {
  const f = behaviourShellWindow();
  /** @type {PromiseWithResolvers<Response>} */
  const request = Promise.withResolvers();
  f.w.fetch = () => request.promise;
  const pending = boot(f.w);
  f.w.dispatchEvent(new f.w.Event("pagehide"));
  request.reject(new Error("late startup failure"));
  const app = await pending;
  assert.notEqual(requiredValue(f.w.document.querySelector("#status")).textContent, "Unavailable");
  assert.equal(f.streams.length, 0);
  app.dispose();
  f.close();
});

void test("a click dispatched from panel text is ignored without navigation", async () => {
  const f = behaviourShellWindow();
  const app = await boot(f.w);
  const panel = requiredValue(f.w.document.querySelector("#panel"));
  const text = f.w.document.createTextNode("plain text");
  panel.append(text);
  const requestsBefore = [...f.requests];
  /** @type {string[]} */
  const errors = [];
  f.w.addEventListener("error", (event) => {
    errors.push(event.message);
    event.preventDefault();
  });
  const click = new f.w.MouseEvent("click", { bubbles: true, cancelable: true });
  text.dispatchEvent(click);
  await behaviourShellSettle();
  assert.equal(click.defaultPrevented, false);
  assert.deepEqual(f.requests, requestsBefore);
  assert.deepEqual(errors, []);
  app.dispose();
  f.close();
});

// @scenario specs/behaviours/viewer-shell.feature: With no file open the panel asks the reader to choose one
void test("behaviour viewer shell: with no file open the panel reads Choose a file from the sidebar.", async () => {
  const f = behaviourShellWindow();
  const app = await boot(f.w);
  assert.equal(requiredHtmlElement(f.w, "#panel").textContent, "Choose a file from the sidebar.");
  app.dispose();
  f.close();
});

// @scenario specs/behaviours/viewer-shell.feature: A file view starts with the file path as its title line
void test("behaviour viewer shell: a file view starts with the file path as its title line", async () => {
  const f = behaviourShellWindow({
    files: {
      "docs/guide.md": {
        html: "<h1>Guide</h1>",
        kind: "markdown",
        path: "docs/guide.md",
        url: "api/raw?path=docs/guide.md",
      },
    },
    url: "http://127.0.0.1:57300/v/token/?file=docs/guide.md",
  });
  const app = await boot(f.w);
  const view = requiredValue(f.w.document.querySelector("#panel .document"));
  assert.equal(requiredValue(view.firstElementChild).className, "file-title");
  assert.equal(requiredValue(view.firstElementChild).textContent, "docs/guide.md");
  app.dispose();
  f.close();
});

// @scenario specs/behaviours/viewer-shell.feature: A file view ends with a Download file link
void test("behaviour viewer shell: a file view ends with a Download file link that asks for the file as a download", async () => {
  const f = behaviourShellWindow({
    files: {
      "docs/guide.md": {
        html: "<h1>Guide</h1>",
        kind: "markdown",
        path: "docs/guide.md",
        url: "api/raw?path=docs/guide.md",
      },
    },
    url: "http://127.0.0.1:57300/v/token/?file=docs/guide.md",
  });
  const app = await boot(f.w);
  const last = requiredValue(requiredValue(f.w.document.querySelector("#panel .document")).lastElementChild);
  assert.equal(last.tagName, "A");
  assert.equal(last.textContent, "Download file");
  const target = new URL(requiredValue(last.getAttribute("href")), f.w.location.href);
  assert.equal(target.searchParams.get("path"), "docs/guide.md");
  assert.equal(target.searchParams.get("download"), "1");
  app.dispose();
  f.close();
});

// @scenario specs/behaviours/viewer-shell.feature: A failed file request shows the server message as red error text
void test("behaviour viewer shell: a failed file request shows the server message in the error style", async () => {
  const f = behaviourShellWindow({
    files: { "missing.md": new Error("file is unavailable") },
    url: "http://127.0.0.1:57300/v/token/?file=missing.md",
  });
  const app = await boot(f.w);
  const failure = requiredValue(f.w.document.querySelector("#panel .document > p"));
  assert.equal(failure.textContent, "file is unavailable");
  assert.equal(failure.className, "error");
  app.dispose();
  f.close();
});

// @scenario specs/behaviours/viewer-shell.feature: A page address names a file and a heading and opens the file at that heading
void test("behaviour viewer shell: a page address opens its file and scrolls to the heading named by the fragment", async () => {
  const f = behaviourShellWindow({
    files: {
      "docs/guide.md": {
        html: '<h2 id="install">Install</h2><p>Steps.</p>',
        kind: "markdown",
        path: "docs/guide.md",
        url: "api/raw?path=docs/guide.md",
      },
    },
    url: "http://127.0.0.1:57300/v/token/?file=docs/guide.md#install",
  });
  const app = await boot(f.w);
  assert.equal(requiredValue(f.w.document.querySelector("#panel .file-title")).textContent, "docs/guide.md");
  assert.ok(f.revealed.has(requiredHtmlElement(f.w, "#install")));
  app.dispose();
  f.close();
});

// @scenario specs/behaviours/viewer-shell.feature: Media fitting and diagram drawing wait until the fonts have loaded
void test("behaviour viewer shell: image fitting and diagram drawing wait until the fonts have loaded", async () => {
  const f = behaviourShellWindow({
    files: {
      "doc.md": behaviourShellMarkdown(
        '<p><img src="api/raw?path=a.png" alt="A"></p><div class="mermaid" data-diagram="good"></div>'
      ),
    },
    url: "http://127.0.0.1:57300/v/token/?file=doc.md",
  });
  /** @type {PromiseWithResolvers<void>} */
  const { promise: fontsLoaded, resolve: release } = Promise.withResolvers();
  Object.defineProperty(f.w.document, "fonts", {
    value: { load: () => fontsLoaded, ready: fontsLoaded },
  });
  const pending = boot(f.w);
  await behaviourShellSettle();
  assert.equal(f.mediaCalls.image, 0, "no image is fitted before the fonts load");
  assert.equal(f.mermaidRenders.length, 0, "no diagram is drawn before the fonts load");
  release();
  const app = await pending;
  assert.equal(f.mediaCalls.image, 1);
  assert.deepEqual(f.mermaidRenders, ["good"]);
  app.dispose();
  f.close();
});

// @scenario specs/behaviours/explorer-sidebar.feature: A folder shows its contents when the reader first expands it
void test("behaviour explorer sidebar: a folder lists its contents when the reader first expands it", async () => {
  const f = behaviourShellWindow({
    tree: (path) =>
      path === "docs"
        ? [{ kind: "file", name: "guide.md", path: "docs/guide.md" }]
        : [{ kind: "directory", name: "docs", path: "docs" }],
  });
  const app = await boot(f.w);
  const folder = () => {
    const button = f.w.document.querySelector("#tree button.folder");
    assert.ok(button instanceof f.w.HTMLButtonElement);
    return button;
  };
  assert.equal(folder().textContent, "docs");
  assert.equal(folder().getAttribute("aria-expanded"), "false");
  assert.equal(f.w.document.querySelectorAll("#tree .children").length, 0);
  folder().click();
  await behaviourShellSettle();
  assert.equal(folder().getAttribute("aria-expanded"), "true");
  const listed = [...f.w.document.querySelectorAll("#tree .children button")];
  assert.deepEqual(
    listed.map((button) => button.textContent),
    ["guide.md"]
  );
  app.dispose();
  f.close();
});

// @scenario specs/behaviours/explorer-sidebar.feature: Clicking a file opens it and marks it as the current page
void test("behaviour explorer sidebar: clicking a file opens it and marks it as the current page", async () => {
  const f = behaviourShellWindow({
    files: {
      "notes.md": {
        html: "<p>Notes</p>",
        kind: "markdown",
        path: "notes.md",
        url: "api/raw?path=notes.md",
      },
    },
    tree: [{ kind: "file", name: "notes.md", path: "notes.md" }],
  });
  const app = await boot(f.w);
  const entry = [...f.w.document.querySelectorAll("#tree button")].find((button) => button.textContent === "notes.md");
  assert.ok(entry instanceof f.w.HTMLButtonElement);
  entry.click();
  await behaviourShellSettle();
  assert.equal(requiredValue(f.w.document.querySelector("#panel .file-title")).textContent, "notes.md");
  assert.equal(requiredValue(f.w.document.querySelector('#tree [aria-current="page"]')).textContent, "notes.md");
  app.dispose();
  f.close();
});

// @scenario specs/behaviours/explorer-sidebar.feature: Opening a file expands its folders and scrolls it into view
void test("behaviour explorer sidebar: opening a file expands its folders and scrolls it into view", async () => {
  const f = behaviourShellWindow({
    files: {
      "docs/deep/guide.md": {
        html: "<p>Guide</p>",
        kind: "markdown",
        path: "docs/deep/guide.md",
        url: "api/raw?path=docs/deep/guide.md",
      },
    },
    tree: (path) => {
      if (path === "docs") {
        return [{ kind: "directory", name: "deep", path: "docs/deep" }];
      }
      if (path === "docs/deep") {
        return [{ kind: "file", name: "guide.md", path: "docs/deep/guide.md" }];
      }
      return [{ kind: "directory", name: "docs", path: "docs" }];
    },
    url: "http://127.0.0.1:57300/v/token/?file=docs/deep/guide.md",
  });
  const app = await boot(f.w);
  /**
   * @param {string} name - The tree entry's label.
   * @returns {HTMLButtonElement} The tree button with that label.
   */
  const named = (name) => {
    const button = [...f.w.document.querySelectorAll("#tree button")].find((item) => item.textContent === name);
    assert.ok(button instanceof f.w.HTMLButtonElement);
    return button;
  };
  assert.equal(named("docs").getAttribute("aria-expanded"), "true");
  assert.equal(named("deep").getAttribute("aria-expanded"), "true");
  const guide = named("guide.md");
  assert.equal(guide.getAttribute("aria-current"), "page");
  assert.ok(f.revealed.has(requiredValue(guide)), "the open file is scrolled into view");
  app.dispose();
  f.close();
});

// @scenario specs/behaviours/explorer-sidebar.feature: The sidebar shortcut uses Cmd on macOS and Ctrl on other platforms
void test(
  "behaviour explorer sidebar: the shortcut uses Cmd on macOS and Ctrl elsewhere, and only the platform key hides the sidebar",
  { concurrency: false },
  async (context) => {
    const rows = [
      { init: { ctrlKey: true }, platform: "Linux x86_64", result: "collapsed" },
      { init: { ctrlKey: true }, platform: "Win32", result: "collapsed" },
      { init: { metaKey: true }, platform: "MacIntel", result: "collapsed" },
      { init: { ctrlKey: true }, platform: "MacIntel", result: "shown" },
    ];
    await Promise.all(
      rows.map((row) =>
        context.test(`${row.platform}: ${JSON.stringify(row.init)} gives ${row.result}`, async () => {
          const f = behaviourShellWindow({ platform: row.platform });
          const app = await boot(f.w);
          f.w.document.dispatchEvent(behaviourShellKey(f.w, row.init));
          const layout = f.w.document.querySelector(".layout");
          assert.ok(layout instanceof f.w.HTMLElement);
          assert.equal(layout.dataset.sidebar, row.result, JSON.stringify(row));
          app.dispose();
          f.close();
        })
      )
    );
  }
);

// @scenario specs/behaviours/explorer-sidebar.feature: Dragging the right edge of the sidebar changes its width
void test("behaviour explorer sidebar: dragging the right edge 50 pixels in a 1200 pixel window makes the sidebar 322 pixels wide", async () => {
  const f = behaviourShellWindow({ width: 1200 });
  const app = await boot(f.w);
  const handle = requiredHtmlElement(f.w, "#sidebar-resizer");
  behaviourShellDrag(f.w, handle, INITIAL_SIDEBAR_WIDTH, DRAGGED_SIDEBAR_WIDTH);
  assert.equal(behaviourShellWidth(f.w), "322px");
  assert.equal(handle.getAttribute("aria-valuenow"), "322");
  app.dispose();
  f.close();
});

// @scenario specs/behaviours/explorer-sidebar.feature: Double-clicking the right edge restores the default width
void test("behaviour explorer sidebar: double-clicking the right edge returns a dragged sidebar to 272 pixels", async () => {
  const f = behaviourShellWindow({ width: 1200 });
  const app = await boot(f.w);
  const handle = requiredHtmlElement(f.w, "#sidebar-resizer");
  behaviourShellDrag(f.w, handle, INITIAL_SIDEBAR_WIDTH, DRAGGED_SIDEBAR_WIDTH);
  assert.equal(behaviourShellWidth(f.w), "322px");
  handle.dispatchEvent(new f.w.MouseEvent("dblclick", { bubbles: true }));
  assert.equal(behaviourShellWidth(f.w), "");
  assert.equal(handle.getAttribute("aria-valuenow"), "272");
  app.dispose();
  f.close();
});

// @scenario specs/behaviours/explorer-sidebar.feature: The sidebar width stays between 176 and the smaller of 640 pixels or 60 percent of the window
void test(
  "behaviour explorer sidebar: the width stops at 176 pixels and at the smaller of 640 pixels or 60 percent of the window",
  { concurrency: false },
  async (context) => {
    const rows = [
      { target: 900, width: "640px", window: 1200 },
      { target: 900, width: "480px", window: 800 },
      { target: 50, width: "176px", window: 800 },
    ];
    await Promise.all(
      rows.map((row) =>
        context.test(`${row.window}px window, ${row.target}px drag gives ${row.width}`, async () => {
          const f = behaviourShellWindow({ width: row.window });
          const app = await boot(f.w);
          behaviourShellDrag(f.w, requiredHtmlElement(f.w, "#sidebar-resizer"), INITIAL_SIDEBAR_WIDTH, row.target);
          assert.equal(behaviourShellWidth(f.w), row.width, JSON.stringify(row));
          app.dispose();
          f.close();
        })
      )
    );
  }
);

// @scenario specs/behaviours/explorer-sidebar.feature: The arrow Home and End keys resize the sidebar from its right edge
void test(
  "behaviour explorer sidebar: the arrow, Shift, Home and End keys resize the sidebar from its right edge",
  { concurrency: false },
  async (context) => {
    const rows = [
      { key: "ArrowRight", shiftKey: false, width: "288px" },
      { key: "ArrowLeft", shiftKey: false, width: "256px" },
      { key: "ArrowRight", shiftKey: true, width: "336px" },
      { key: "ArrowLeft", shiftKey: true, width: "208px" },
      { key: "Home", shiftKey: false, width: "176px" },
      { key: "End", shiftKey: false, width: "640px" },
    ];
    await Promise.all(
      rows.map((row) =>
        context.test(`${row.shiftKey ? "Shift+" : ""}${row.key} gives ${row.width}`, async () => {
          const f = behaviourShellWindow({ width: 1200 });
          const app = await boot(f.w);
          const handle = requiredHtmlElement(f.w, "#sidebar-resizer");
          handle.dispatchEvent(
            new f.w.KeyboardEvent("keydown", {
              bubbles: true,
              cancelable: true,
              key: row.key,
              shiftKey: row.shiftKey,
            })
          );
          assert.equal(behaviourShellWidth(f.w), row.width, JSON.stringify(row));
          app.dispose();
          f.close();
        })
      )
    );
  }
);

// @scenario specs/behaviours/explorer-sidebar.feature: A chosen sidebar width is kept after the page reloads
void test("behaviour explorer sidebar: a dragged width is saved and is kept after the page reloads", async () => {
  const f = behaviourShellWindow({ width: 1200 });
  const app = await boot(f.w);
  behaviourShellDrag(f.w, requiredHtmlElement(f.w, "#sidebar-resizer"), INITIAL_SIDEBAR_WIDTH, DRAGGED_SIDEBAR_WIDTH);
  assert.equal(f.w.localStorage.getItem("media-glance.sidebar-width"), "322");
  app.dispose();
  const reloaded = await boot(f.w);
  assert.equal(behaviourShellWidth(f.w), "322px");
  assert.equal(requiredHtmlElement(f.w, "#sidebar-resizer").getAttribute("aria-valuenow"), "322");
  reloaded.dispose();
  f.close();
});

// @scenario specs/behaviours/explorer-sidebar.feature: A saved sidebar width that is not a plain number is ignored
void test(
  "behaviour explorer sidebar: a saved width that is not a plain number is ignored and the default of 272 pixels is used",
  { concurrency: false },
  async (context) => {
    await Promise.all(
      ["wide", "12px", "16rem"].map((saved) =>
        context.test(`saved width ${saved}`, async () => {
          const f = behaviourShellWindow({
            storage: { "media-glance.sidebar-width": saved },
            width: 1200,
          });
          const app = await boot(f.w);
          assert.equal(behaviourShellWidth(f.w), "", saved);
          assert.equal(requiredHtmlElement(f.w, "#sidebar-resizer").getAttribute("aria-valuenow"), "272", saved);
          app.dispose();
          f.close();
        })
      )
    );
  }
);

// @scenario specs/behaviours/theme.feature: Clicking the theme button saves the choice for this origin
void test("behaviour theme: clicking the theme button saves the choice and a reload opens in that mode", async () => {
  const f = behaviourShellWindow();
  const app = await boot(f.w);
  assert.equal(f.w.document.documentElement.dataset.theme, "light");
  requiredHtmlElement(f.w, "#theme-toggle").click();
  await behaviourShellSettle();
  assert.equal(f.w.document.documentElement.dataset.theme, "dark");
  assert.equal(f.w.localStorage.getItem("media-glance.theme"), "dark");
  app.dispose();
  const reloaded = await boot(f.w);
  assert.equal(f.w.document.documentElement.dataset.theme, "dark");
  reloaded.dispose();
  f.close();
});

// @scenario specs/behaviours/theme.feature: Switching the theme keeps the file, scroll position, zoom, pan and expanded view
void test("behaviour theme: switching the theme keeps the file, both scroll positions, the image zoom and pan", async () => {
  const f = behaviourShellWindow({
    files: { "doc.md": behaviourShellMarkdown("<p>Long document</p>") },
    url: "http://127.0.0.1:57300/v/token/?file=doc.md",
  });
  f.w.mediaViewers = (state) => {
    f.mediaStates.push(state);
    if (f.mediaStates.length === 1) {
      state.items.set("saved", { left: 10, top: 20, zoom: 2 });
    }
    return { complete: mock.fn(), diagram: mock.fn(), dispose: mock.fn(), image: mock.fn() };
  };
  const app = await boot(f.w);
  const address = f.w.location.href;
  requiredHtmlElement(f.w, "#panel").scrollTop = DOCUMENT_SCROLL_POSITION;
  requiredValue(f.w.document.querySelector("nav")).scrollTop = SIDEBAR_SCROLL_POSITION;
  requiredHtmlElement(f.w, "#theme-toggle").click();
  await behaviourShellSettle();
  assert.equal(f.w.document.documentElement.dataset.theme, "dark");
  assert.equal(f.w.location.href, address);
  assert.equal(requiredValue(f.w.document.querySelector("#panel .file-title")).textContent, "doc.md");
  assert.equal(requiredHtmlElement(f.w, "#panel").scrollTop, DOCUMENT_SCROLL_POSITION);
  assert.equal(requiredValue(f.w.document.querySelector("nav")).scrollTop, SIDEBAR_SCROLL_POSITION);
  assert.equal(f.mediaStates.at(-1), f.mediaStates[0]);
  assert.deepEqual(requiredValue(f.mediaStates.at(-1)).items.get("saved"), {
    left: 10,
    top: 20,
    zoom: 2,
  });
  app.dispose();
  f.close();
});

// @scenario specs/behaviours/theme.feature: Mermaid diagrams are redrawn in the colours of the new mode
void test("behaviour theme: a Mermaid diagram is redrawn with the light-to-dark text colour after the switch", async () => {
  const f = behaviourShellWindow({
    files: {
      "doc.md": behaviourShellMarkdown('<div class="mermaid" data-diagram="good"></div>'),
    },
    url: "http://127.0.0.1:57300/v/token/?file=doc.md",
  });
  const app = await boot(f.w);
  assert.equal(requiredValue(requiredValue(f.mermaidOptions.at(-1)).themeVariables).textColor, "#24292f");
  requiredHtmlElement(f.w, "#theme-toggle").click();
  await behaviourShellSettle();
  const last = requiredValue(f.mermaidOptions.at(-1));
  assert.equal(last.theme, "dark");
  assert.equal(requiredValue(last.themeVariables).textColor, "#e0e8f2");
  assert.equal(requiredValue(last.themeVariables).primaryTextColor, "#e0e8f2");
  app.dispose();
  f.close();
});

void test("viewer displays an error for an invalid directory response", async () => {
  const f = behaviourShellWindow();
  const fetch = f.w.fetch.bind(f.w);
  f.w.fetch = async (route) => {
    if (typeof route === "string" && route.startsWith("api/tree?")) {
      return jsonResponse({ entries: null });
    }
    return fetch(route);
  };
  const app = await boot(f.w);
  assert.match(requiredValue(f.w.document.querySelector("#tree")).textContent, /Invalid tree response/u);
  app.dispose();
  f.close();
});

void test("viewer ignores watch errors after it is disposed", async () => {
  const f = behaviourShellWindow();
  const app = await boot(f.w);
  const status = requiredValue(f.w.document.querySelector("#status"));
  const previous = status.textContent;
  app.dispose();
  await requiredValue(f.streams[0]).emit("watch-error", JSON.stringify({ error: "late failure" }));
  assert.equal(status.textContent, previous);
  f.close();
});

void test("viewer rejects media responses without an accessible name", async () => {
  await Promise.all(
    ["image", "pdf"].map(async (kind) => {
      const f = behaviourShellWindow({ url: "http://127.0.0.1:57300/v/token/?file=asset" });
      const fetch = f.w.fetch.bind(f.w);
      f.w.fetch = async (route) => {
        if (typeof route === "string" && route.startsWith("api/file?")) {
          return jsonResponse({ kind, path: "asset", url: "api/raw?path=asset" });
        }
        return fetch(route);
      };
      const app = await boot(f.w);
      assert.match(requiredValue(f.w.document.querySelector("#panel")).textContent, /Invalid file response/u);
      app.dispose();
      f.close();
    })
  );
});

void test("viewer ignores a directory response arriving after disposal", async () => {
  const f = behaviourShellWindow({ tree: [{ kind: "file", name: "one", path: "one" }] });
  const fetch = f.w.fetch.bind(f.w);
  /** @type {PromiseWithResolvers<Response>} */
  const pending = Promise.withResolvers();
  let delayTree = false;
  f.w.fetch = async (route) => {
    if (delayTree && typeof route === "string" && route.startsWith("api/tree?")) {
      return pending.promise;
    }
    return fetch(route);
  };
  const app = await boot(f.w);
  const tree = requiredValue(f.w.document.querySelector("#tree"));
  const original = tree.textContent;
  delayTree = true;
  const refresh = app.refresh();
  app.dispose();
  pending.resolve(jsonResponse({ entries: [{ kind: "file", name: "late", path: "late" }] }));
  await refresh;
  assert.equal(tree.textContent, original);
  f.close();
});

void test("viewer ignores a failed file response after navigation changes", async () => {
  const f = behaviourShellWindow();
  const fetch = f.w.fetch.bind(f.w);
  /** @type {PromiseWithResolvers<Response>} */
  const pending = Promise.withResolvers();
  f.w.fetch = async (route) => {
    if (typeof route === "string" && route === "api/file?path=first") {
      return pending.promise;
    }
    if (typeof route === "string" && route === "api/file?path=second") {
      return jsonResponse({ html: "Current", kind: "markdown", path: "second", url: "api/raw?path=second" });
    }
    return fetch(route);
  };
  const app = await boot(f.w);
  const first = app.navigate("first");
  await app.navigate("second");
  pending.resolve(new Response("late failure", { status: 500 }));
  await first;
  const panel = requiredValue(f.w.document.querySelector("#panel"));
  assert.match(panel.textContent, /Current/u);
  assert.doesNotMatch(panel.textContent, /late failure/u);
  app.dispose();
  f.close();
});

void test("viewer reports when its tree is removed during a refresh", async () => {
  const f = behaviourShellWindow();
  const fetch = f.w.fetch.bind(f.w);
  /** @type {PromiseWithResolvers<Response>} */
  const pending = Promise.withResolvers();
  let delayTree = false;
  f.w.fetch = async (route) => {
    if (delayTree && typeof route === "string" && route.startsWith("api/tree?")) {
      return pending.promise;
    }
    return fetch(route);
  };
  const app = await boot(f.w);
  delayTree = true;
  const refresh = app.refresh();
  requiredValue(f.w.document.querySelector("#tree")).remove();
  pending.resolve(jsonResponse({ entries: [] }));
  await assert.rejects(refresh, /Viewer tree has no parent/u);
  app.dispose();
  f.close();
});

void test("viewer reports a failed live refresh through the window instead of leaving it unhandled", async () => {
  const f = behaviourShellWindow();
  /** @type {unknown[]} */
  const reported = [];
  f.w.reportError = (error) => {
    reported.push(error);
  };
  const app = await boot(f.w);
  requiredValue(f.w.document.querySelector("#tree")).remove();
  await requiredValue(f.streams[0]).emit("change");
  await behaviourShellSettle();
  assert.equal(reported.length, 1);
  const [first] = reported;
  assert.ok(first instanceof Error);
  assert.match(first.message, /Viewer tree has no parent/u);
  app.dispose();
  f.close();
});

void test("disposing during folder expansion prevents a new event subscription", async () => {
  const f = behaviourShellWindow({ tree: [{ kind: "directory", name: "folder", path: "folder" }] });
  const fetch = f.w.fetch.bind(f.w);
  /** @type {PromiseWithResolvers<Response>} */
  const pending = Promise.withResolvers();
  let delayTree = false;
  f.w.fetch = async (route) => {
    if (delayTree && typeof route === "string" && route.startsWith("api/tree?")) {
      return pending.promise;
    }
    return fetch(route);
  };
  const app = await boot(f.w);
  delayTree = true;
  const folder = requiredValue(f.w.document.querySelector(".folder"));
  assert.ok(folder instanceof f.w.HTMLElement);
  folder.click();
  app.dispose();
  pending.resolve(jsonResponse({ entries: [] }));
  await behaviourShellSettle();
  assert.equal(f.streams.length, 1);
  assert.equal(requiredValue(f.streams[0]).closed, true);
  f.close();
});

void test("file and tree responses are checked before the viewer renders them", () => {
  assert.throws(() => checkedFileResponse(Reflect.get({}, "absent")), { message: "Invalid file response: undefined" });
  assert.throws(() => checkedFileResponse(null), { message: "Invalid file response" });
  assert.throws(() => checkedFileResponse({ kind: "text", path: "a.md" }), { message: "Invalid file response" });
  assert.throws(() => checkedFileResponse({ html: 3, kind: "text", path: "a.md", url: "u" }), {
    message: "Invalid file response",
  });
  assert.deepEqual(
    checkedFileResponse({ html: "<p>x</p>", kind: "text", name: "n", path: "a.md", text: "x", url: "u" }),
    {
      html: "<p>x</p>",
      kind: "text",
      name: "n",
      path: "a.md",
      text: "x",
      url: "u",
    }
  );
  const { name, ...minimal } = checkedFileResponse({ kind: "text", path: "a.md", url: "u" });
  assert.equal(name, undefined, "an absent name stays absent");
  assert.deepEqual(minimal, { html: "", kind: "text", path: "a.md", text: "", url: "u" });
  assert.throws(() => checkedTreeEntry({ name: "a" }), { message: "Invalid tree entry" });
  assert.deepEqual(checkedTreeEntry({ kind: "file", name: "a", path: "a" }), { kind: "file", name: "a", path: "a" });
});
