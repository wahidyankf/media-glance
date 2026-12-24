import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { boot } from "#web/app.js";
import { mediaViewers } from "#web/media.js";
import { createResizeObserverFixture } from "#test/unit/frontend-resize-observer.mjs";

const FIXTURE_IMAGE_WIDTH = 1600;
const FIXTURE_IMAGE_HEIGHT = 800;
const FIXTURE_VIEWPORT_WIDTH = 600;
const FIXTURE_VIEWPORT_HEIGHT = 400;
const MAX_SEARCH_QUERY_RUNES = 256;
const FIXTURE_POINTER_ID = 7;

/**
 * @template {Element} T - Element type.
 * @param {T | null | undefined} element
 * @returns {T}
 */
function requiredElement(element) {
  assert.ok(element, "Expected fixture element to exist");
  return element;
}

/**
 * @template T - Expected fixture value.
 * @param {T | null | undefined} value
 * @returns {T}
 */
function requiredValue(value) {
  assert.ok(value !== null && value !== undefined, "Expected fixture value to exist");
  return value;
}

/**
 * @param {Element | null} element
 * @returns {HTMLElement} The required HTML element.
 */
function requiredHtml(element) {
  const node = requiredElement(element);
  const window = node.ownerDocument.defaultView;
  assert.ok(window, "Expected fixture document to have a window");
  assert.ok(node instanceof window.HTMLElement, "Expected an HTML element");
  return node;
}

/**
 * @param {Element | null} element
 * @returns {HTMLDialogElement} The required dialog.
 */
function requiredDialog(element) {
  const node = requiredElement(element);
  const window = node.ownerDocument.defaultView;
  assert.ok(window, "Expected fixture document to have a window");
  assert.ok(node instanceof window.HTMLDialogElement, "Expected a dialog element");
  return node;
}

/**
 * @param {Element | null} element
 * @returns {HTMLAnchorElement} The required anchor.
 */
function requiredAnchor(element) {
  const node = requiredElement(element);
  const window = node.ownerDocument.defaultView;
  assert.ok(window, "Expected fixture document to have a window");
  assert.ok(node instanceof window.HTMLAnchorElement, "Expected an anchor element");
  return node;
}

/**
 * @param {Element | null} element
 * @returns {HTMLButtonElement} The required button.
 */
function requiredButton(element) {
  const node = requiredElement(element);
  const window = node.ownerDocument.defaultView;
  assert.ok(window, "Expected fixture document to have a window");
  assert.ok(node instanceof window.HTMLButtonElement, "Expected a button element");
  return node;
}

/**
 * @param {Element | null} element
 * @returns {HTMLInputElement} The required input.
 */
function requiredInput(element) {
  const node = requiredElement(element);
  const window = node.ownerDocument.defaultView;
  assert.ok(window, "Expected fixture document to have a window");
  assert.ok(node instanceof window.HTMLInputElement, "Expected an input element");
  return node;
}

/**
 * @param {Node} node
 * @returns {SVGSVGElement} The required SVG root.
 */
function requiredSvg(node) {
  const window = node.ownerDocument?.defaultView;
  assert.ok(window, "Expected fixture document to have a window");
  assert.ok(node instanceof window.SVGSVGElement, "Expected an SVG root");
  return node;
}

/**
 * @typedef {{name: string, path: string, kind: string}} TreeEntry
 * @typedef {Record<string, unknown> | Error | (() => Promise<Response>)} FileFixture
 * @typedef {import("../../web/app.js").AppHost & {
 *   PointerEvent: typeof PointerEvent,
 *   ResizeObserver: typeof ResizeObserver,
 *   loadMermaid: () => Promise<{default: import("../../web/app.js").MermaidPort}>,
 * } & Pick<import("jsdom").DOMWindow, "Event" | "KeyboardEvent" | "MouseEvent" |
 *   "PopStateEvent" | "dispatchEvent" | "addEventListener">} FixtureWindow
 * @typedef {{readonly closed: boolean, emitNow: (name: string, data?: unknown) => void,
 *   emit: (name: string, data?: unknown) => Promise<void>}} FixtureStream
 * @typedef {{w: FixtureWindow, dom: JSDOM, files: Record<string, FileFixture>,
 *   revealed: Pick<WeakSet<HTMLElement>, "has">, requests: readonly string[], streams: readonly FixtureStream[],
 *   timers: readonly (() => void)[], advanceTimers: () => Promise<void>, readonly disconnects: number}} FrontendFixture
 * @typedef {{captured: number[], released: number[]}} PointerCaptureLog
 */

/**
 * The fixture returns the supplied object exactly, including malformed or missing data used by error-path tests.
 * @param {unknown} value
 * @returns {Response}
 */
function jsonResponse(value) {
  return Object.assign(new Response(null), { json: () => Promise.resolve(value) });
}

/**
 * @param {string | URL | Request} route
 * @returns {string}
 */
function stringRoute(route) {
  assert.ok(typeof route === "string", "Viewer API requests use string routes");
  return route;
}

/**
 * @param {unknown} candidate
 * @returns {candidate is () => unknown}
 */
function isTimerCallback(candidate) {
  return typeof candidate === "function";
}

/** @returns {{callback?: () => void}} The callback becomes available when the mocked operation starts. */
function pendingCallback() {
  return {};
}

/** @param {{readonly callback?: () => void}} pending */
function invokePending(pending) {
  assert.ok(pending.callback, "Expected the deferred operation to have started");
  pending.callback();
}

/** @param {{mediaViewers?: typeof mediaViewers}} host */
function useRealMediaViewers(host) {
  delete host.mediaViewers;
}

/**
 * The installed JSDOM implements this constructor; its DOMWindow declaration omits it.
 * @param {unknown} candidate
 * @param {typeof MouseEvent} mouseEvent
 * @returns {candidate is typeof PointerEvent}
 */
function isPointerEventConstructor(candidate, mouseEvent) {
  if (typeof candidate !== "function") {
    return false;
  }
  /** @type {unknown} */
  const prototype = Reflect.get(candidate, "prototype");
  return prototype instanceof mouseEvent && "pointerId" in prototype && "isPrimary" in prototype;
}

/** @returns {Promise<void>} */
function settle() {
  // The fixture runs its events on promise chains, not timers. Count actual queued microtask turns.
  const turns = 100;
  return new Promise((resolve) => {
    let remaining = turns;
    function tick() {
      remaining -= 1;
      if (remaining === 0) {
        resolve();
      } else {
        queueMicrotask(tick);
      }
    }
    queueMicrotask(tick);
  });
}

/**
 * Run a fixed fixture scenario array in order. Each case settles before the next starts.
 * @template T - One fixture scenario.
 * @param {readonly T[]} cases
 * @param {(fixtureCase: T) => Promise<void>} run
 * @returns {Promise<void>}
 */
function runCases(cases, run) {
  let chain = Promise.resolve();
  for (const fixtureCase of cases) {
    const previous = chain;
    chain = (async () => {
      await previous;
      await run(fixtureCase);
    })();
  }
  return chain;
}

function ignoreViewerEffect() {
  // A fixture without a real renderer deliberately ignores visual side effects.
}

function retainCanceledTimer() {
  // Keep queued timer callbacks available so tests can exercise obsolete callbacks after cancellation.
}

/** @this {HTMLDialogElement} */
function showFixtureModal() {
  this.open = true;
  this.querySelector("input")?.focus();
}

/** @this {HTMLDialogElement} */
function closeFixtureModal() {
  this.open = false;
}

/** @type {FixtureWindow["CSS"]} */
const fixtureCSS = { escape: (value) => value };

/** @type {FixtureWindow["matchMedia"]} */
const fixtureMatchMedia = () => ({ matches: false });

/** @type {FixtureWindow["loadMermaid"]} */
const fixtureLoadMermaid = async () => ({
  default: {
    initialize: ignoreViewerEffect,
    async render(id, source) {
      if (source === "bad") {
        throw new Error("syntax");
      }
      return { svg: '<svg viewBox="0 0 100 100"></svg>' };
    },
  },
});

/** @type {typeof mediaViewers} */
const fixtureViewers = () => ({
  complete: ignoreViewerEffect,
  diagram: ignoreViewerEffect,
  dispose: ignoreViewerEffect,
  image: ignoreViewerEffect,
});

/**
 * @param {Record<string, FileFixture>} files
 * @param {readonly TreeEntry[] | ((path: string) => readonly TreeEntry[])} tree
 * @returns {FrontendFixture}
 */
function fixture(files = {}, tree = []) {
  const dom = new JSDOM(
    '<header><button id="sidebar-toggle" type="button" aria-controls="sidebar" aria-expanded="true">Hide sidebar</button><b id="workspace"></b><span id="status"></span><button id="search-files" type="button">Search files</button><button id="theme-toggle" type="button">Light mode</button></header><dialog id="file-finder" aria-labelledby="file-finder-title"><h2 id="file-finder-title">Search files</h2><label for="file-finder-query">File name or path</label><input id="file-finder-query" type="search" aria-controls="file-finder-results" /><p id="file-finder-status" role="status"></p><div id="file-finder-results" role="listbox" aria-label="Files"></div><button id="file-finder-close" type="button">Close</button></dialog><div class="layout"><nav id="sidebar"><div id="tree"></div></nav><div id="sidebar-resizer" role="separator" aria-orientation="vertical" aria-controls="sidebar" aria-label="Resize sidebar" aria-valuemin="176" aria-valuemax="640" aria-valuenow="272" tabindex="0"></div><main id="panel"></main></div>',
    { url: "http://127.0.0.1:57300/v/token/?file=doc.md" }
  );
  const w = dom.window;
  /** @type {WeakSet<HTMLElement>} */
  const revealed = new WeakSet();
  w.HTMLElement.prototype.scrollIntoView = function scrollIntoView() {
    revealed.add(this);
  };
  w.HTMLDialogElement.prototype.showModal = showFixtureModal;
  w.HTMLDialogElement.prototype.close = closeFixtureModal;
  /** @type {string[]} */
  const requests = [];
  /** @type {InstanceType<typeof EventSource>[]} */
  const streams = [];
  /** @type {(() => void)[]} */
  const timers = [];
  let disconnects = 0;
  const ResizeObserver = createResizeObserverFixture(() => {
    disconnects++;
  });
  w.fetch = async (route) => {
    const address = stringRoute(route);
    requests.push(address);
    const url = new URL(address, w.location.href);
    const path = url.searchParams.get("path") ?? "";
    if (url.pathname.endsWith("/info")) {
      return jsonResponse({ root: "/synthetic/workspace" });
    }
    if (url.pathname.endsWith("/tree")) {
      return jsonResponse({ entries: typeof tree === "function" ? tree(path) : tree });
    }
    const result = files[path];
    if (result instanceof Error) {
      return new Response(result.message, { status: 500 });
    }
    if (typeof result === "function") {
      return result();
    }
    return jsonResponse(result);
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
     * @param {(event: MessageEvent) => void} fn
     */
    addEventListener(name, fn) {
      this.listeners.set(name, fn);
    }
    close() {
      this.closed = true;
    }
    /**
     * @param {string} name
     * @param {unknown} [data]
     */
    emitNow(name, data) {
      this.listeners.get(name)?.(new w.MessageEvent(name, { data }));
    }
    /**
     * @param {string} name
     * @param {unknown} [data]
     */
    async emit(name, data) {
      this.emitNow(name, data);
      await settle();
    }
  };
  w.setTimeout = (fn) => {
    assert.ok(isTimerCallback(fn), "Expected a viewer timer callback");
    timers.push(() => {
      fn();
    });
    return timers.length;
  };
  w.clearTimeout = retainCanceledTimer;
  /** @type {unknown} */
  const nativePointerEvent = Reflect.get(w, "PointerEvent");
  assert.ok(isPointerEventConstructor(nativePointerEvent, w.MouseEvent), "JSDOM must supply native PointerEvent");
  /** @type {FixtureWindow} */
  const window = Object.assign(w, {
    CSS: fixtureCSS,
    EventSource,
    PointerEvent: nativePointerEvent,
    ResizeObserver,
    loadMermaid: fixtureLoadMermaid,
    matchMedia: fixtureMatchMedia,
    mediaViewers: fixtureViewers,
  });
  return {
    advanceTimers: async () => {
      await runCases(timers.splice(0), async (fn) => {
        fn();
        await settle();
      });
    },
    get disconnects() {
      return disconnects;
    },
    dom,
    files,
    requests,
    revealed,
    streams,
    timers,
    w: window,
  };
}

/**
 * @param {string} html
 * @returns {{path: string, kind: string, html: string, url: string}} The fixture document.
 */
const markdown = (html) => ({
  html,
  kind: "markdown",
  path: "doc.md",
  url: "api/raw?path=doc.md",
});

// @scenario specs/behaviours/markdown-and-code.feature: HTTP and HTTPS links open in a new tab without a referrer
await test("external HTTP links request a separate context safely, preserving local and mailto links", async () => {
  const f = fixture({
    "doc.md": markdown(
      '<a id="http" href="http://example.test/read">HTTP</a>' +
        '<a id="https" href="https://example.test/read">HTTPS</a>' +
        '<a id="auto" href="https://example.test/auto">https://example.test/auto</a>' +
        '<a id="linked" href="https://example.test/image"><img src="api/raw?path=a.png"></a>' +
        '<a id="local" data-file="next.md" href="http://127.0.0.1:57300/v/token/?file=next.md">Local</a>' +
        '<a id="mail" href="mailto:reader@example.test">Email</a>' +
        '<a id="anchor" href="#section">Section</a>' +
        '<a id="relative" href="?file=next.md">Relative</a>'
    ),
  });
  const app = await boot(f.w);
  for (const id of ["http", "https", "auto", "linked"]) {
    const link = requiredAnchor(f.w.document.querySelector(`#${id}`));
    assert.equal(link.target, "_blank", `${id} should request a separate browsing context`);
    assert.equal(link.rel, "noopener noreferrer", `${id} should protect the opener and referrer`);
  }
  for (const id of ["local", "mail", "anchor", "relative"]) {
    assert.equal(
      requiredAnchor(f.w.document.querySelector(`#${id}`)).target,
      "",
      `${id} must keep its existing navigation semantics`
    );
  }
  assert.equal(f.w.location.search, "?file=doc.md");
  app.dispose();
  f.dom.window.close();
});

// @scenario specs/behaviours/theme.feature: The page opens in the system mode when no choice is saved
// @scenario specs/behaviours/theme.feature: A saved light or dark choice overrides the system preference
// @scenario specs/behaviours/theme.feature: An invalid saved theme value falls back to the system preference
// @scenario specs/behaviours/theme.feature: The header button names the mode it switches to
await test("theme follows the system initially, persists manual choices and tolerates invalid or denied storage", async () => {
  await runCases(
    [
      { initial: "dark", saved: null, systemDark: true },
      { initial: "light", saved: null, systemDark: false },
      { initial: "dark", saved: "dark", systemDark: false },
      { initial: "light", saved: "light", systemDark: true },
      { initial: "dark", saved: "invalid", systemDark: true },
      { denied: true, initial: "light", systemDark: false },
      { deniedWrite: true, initial: "dark", systemDark: true },
    ],
    async (scenario) => {
      const f = fixture({ "doc.md": markdown("Theme fixture") });
      f.w.matchMedia = () => ({ matches: scenario.systemDark });
      if (scenario.saved) {
        f.w.localStorage.setItem("media-glance.theme", scenario.saved);
      }
      if (scenario.denied) {
        Object.defineProperty(f.w, "localStorage", {
          get() {
            throw new Error("storage denied");
          },
        });
      }
      if (scenario.deniedWrite) {
        Object.defineProperty(f.w, "localStorage", {
          value: {
            getItem() {
              return null;
            },
            setItem() {
              throw new Error("storage quota");
            },
          },
        });
      }
      const app = await boot(f.w);
      assert.equal(f.w.document.documentElement.dataset.theme, scenario.initial);
      f.w.document.dispatchEvent(new f.w.MouseEvent("click", { bubbles: true }));
      assert.equal(f.w.document.documentElement.dataset.theme, scenario.initial);
      const button = requiredHtml(f.w.document.querySelector("#theme-toggle"));
      const next = scenario.initial === "dark" ? "light" : "dark";
      assert.equal(button.textContent, `${next === "light" ? "Light" : "Dark"} mode`);
      button.click();
      await settle();
      assert.equal(f.w.document.documentElement.dataset.theme, next);
      if (!scenario.denied && !scenario.deniedWrite) {
        assert.equal(f.w.localStorage.getItem("media-glance.theme"), next);
      }
      app.dispose();
      button.click();
      assert.equal(f.w.document.documentElement.dataset.theme, next, "disposed theme control must stop reacting");
      f.dom.window.close();
    }
  );
});

await test("theme changes re-render Mermaid and preserve file, document scroll, explorer scroll and media state", async () => {
  const f = fixture({
    "doc.md": markdown('<div class="mermaid" data-diagram="good"></div>'),
  });
  f.w.matchMedia = () => ({ matches: true });
  /** @type {(string | undefined)[]} */
  const themes = [];
  const savedZoom = 2;
  /** @type {import("../../web/media.js").MediaState[]} */
  const states = [];
  /** @type {(boolean | undefined)[]} */
  const preservation = [];
  f.w.loadMermaid = async () => ({
    default: {
      initialize(options) {
        themes.push(options.theme);
      },
      async render() {
        return { svg: '<svg viewBox="0 0 100 100"></svg>' };
      },
    },
  });
  f.w.mediaViewers = (state) => {
    states.push(state);
    if (states.length === 1) {
      state.items.set("saved", { left: 10, top: 20, zoom: savedZoom });
      state.expanded = "saved";
    }
    return {
      complete: ignoreViewerEffect,
      diagram: ignoreViewerEffect,
      dispose(preserve) {
        preservation.push(preserve);
      },
      image: ignoreViewerEffect,
    };
  };
  const app = await boot(f.w);
  const fileScroll = 80;
  const explorerScroll = 60;
  const address = f.w.location.href;
  requiredElement(f.w.document.querySelector("#panel")).scrollTop = fileScroll;
  requiredElement(f.w.document.querySelector("nav")).scrollTop = explorerScroll;
  requiredHtml(f.w.document.querySelector("#theme-toggle")).click();
  await settle();
  assert.deepEqual(themes, ["dark", "default"]);
  assert.equal(f.w.location.href, address);
  assert.equal(requiredElement(f.w.document.querySelector("#panel")).scrollTop, fileScroll);
  assert.equal(requiredElement(f.w.document.querySelector("nav")).scrollTop, explorerScroll);
  const currentState = requiredValue(states.at(-1));
  assert.equal(currentState, states[0]);
  assert.equal(requiredValue(currentState.items.get("saved")).zoom, savedZoom);
  assert.equal(currentState.expanded, "saved");
  assert.equal(preservation[0], true);
  assert.equal(f.w.document.querySelectorAll("[data-theme-control]").length, 1);
  app.dispose();
  f.dom.window.close();
});

await test("expanded media has no theme selector and preserves the header-selected mode through refresh", async () => {
  const f = fixture({
    "doc.md": markdown('<img alt="Example" src="api/raw?path=image.svg">'),
  });
  useRealMediaViewers(f.w);
  Object.defineProperties(f.w.HTMLImageElement.prototype, {
    complete: {
      get() {
        return true;
      },
    },
    naturalHeight: {
      get() {
        return FIXTURE_IMAGE_HEIGHT;
      },
    },
    naturalWidth: {
      get() {
        return FIXTURE_IMAGE_WIDTH;
      },
    },
  });
  Object.defineProperty(f.w.HTMLElement.prototype, "clientWidth", {
    get() {
      return FIXTURE_VIEWPORT_WIDTH;
    },
  });
  Object.defineProperty(f.w.HTMLElement.prototype, "clientHeight", {
    get() {
      return FIXTURE_VIEWPORT_HEIGHT;
    },
  });
  const app = await boot(f.w);
  requiredHtml(f.w.document.querySelector('[aria-label="Expand Example"]')).click();
  assert.equal(
    f.w.document.querySelector(".media-dialog [data-theme-control]"),
    null,
    "expanded assets must not contain theme selection"
  );
  assert.equal(f.w.document.querySelectorAll("[data-theme-control]").length, 1);
  assert.equal(f.w.document.documentElement.dataset.theme, "light");
  await app.refresh();
  await settle();
  assert.equal(f.w.document.querySelector(".media-dialog [data-theme-control]"), null);
  assert.ok(f.w.document.querySelector(".media-dialog"), "live refresh preserves expanded media");
  requiredHtml(f.w.document.querySelector('[aria-label="Close expanded view"]')).click();
  requiredHtml(f.w.document.querySelector("#theme-toggle")).click();
  await settle();
  assert.equal(f.w.document.documentElement.dataset.theme, "dark");
  requiredHtml(f.w.document.querySelector('[aria-label="Expand Example"]')).click();
  assert.equal(f.w.document.querySelector(".media-dialog [data-theme-control]"), null);
  assert.equal(f.w.document.documentElement.dataset.theme, "dark");
  app.dispose();
  assert.equal(f.w.document.querySelector(".media-dialog"), null);
  f.dom.window.close();
});

// @scenario specs/behaviours/markdown-and-code.feature: Copy puts the exact text on the clipboard with tabs and newlines kept
// @scenario specs/behaviours/markdown-and-code.feature: Copy reports whether the clipboard accepted the text
// @scenario specs/behaviours/markdown-and-code.feature: The Copy button is disabled while a copy is pending
await test("code copy uses exact rendered code, reports results and ignores obsolete pending controls", async () => {
  const code = 'GET /notes?x=1&y=2\n\t{"label":"<safe>"}\n';
  const f = fixture({
    "doc.md": markdown(
      "<p><code>inline</code></p><pre><code>GET /notes?x=1&amp;y=2\n\t{&quot;label&quot;:&quot;&lt;safe&gt;&quot;}\n</code></pre>"
    ),
  });
  /** @type {string[]} */
  const copies = [];
  Object.defineProperty(f.w.navigator, "clipboard", {
    configurable: true,
    value: {
      /** @param {string} text */
      async writeText(text) {
        copies.push(text);
      },
    },
  });
  const app = await boot(f.w);
  const button = requiredButton(f.w.document.querySelector("[data-copy-code]"));
  assert.ok(button, "fenced code needs an accessible copy action");
  assert.equal(button.getAttribute("aria-label"), "Copy code");
  assert.equal(f.w.document.querySelectorAll("[data-copy-code]").length, 1, "inline code gets no copy action");
  button.click();
  await settle();
  assert.deepEqual(copies, [code]);
  assert.equal(requiredElement(f.w.document.querySelector("pre [role=status]")).textContent, "Copied");
  assert.equal(button.disabled, false);
  f.w.navigator.clipboard.writeText = async () => {
    throw new Error("denied");
  };
  button.click();
  await settle();
  assert.equal(requiredElement(f.w.document.querySelector("pre [role=status]")).textContent, "Copy failed");
  Object.defineProperty(f.w.navigator, "clipboard", {
    configurable: true,
    value: undefined,
  });
  button.click();
  await settle();
  assert.equal(requiredElement(f.w.document.querySelector("pre [role=status]")).textContent, "Copy failed");
  const pendingCopy = pendingCallback();
  Object.defineProperty(f.w.navigator, "clipboard", {
    configurable: true,
    value: {
      writeText() {
        /** @type {PromiseWithResolvers<void>} */
        const pending = Promise.withResolvers();
        pendingCopy.callback = pending.resolve;
        return pending.promise;
      },
    },
  });
  button.click();
  await settle();
  assert.equal(button.disabled, true);
  await app.refresh();
  await settle();
  const fresh = requiredButton(f.w.document.querySelector("[data-copy-code]"));
  invokePending(pendingCopy);
  await settle();
  assert.notEqual(fresh, button);
  assert.equal(requiredElement(f.w.document.querySelector("pre [role=status]")).textContent, "");
  fresh.click();
  await settle();
  app.dispose();
  invokePending(pendingCopy);
  await settle();
  assert.equal(fresh.disabled, true, "disposed page must not mutate pending copy controls");
  f.dom.window.close();
});

await test("viewer waits for bundled UI/math fonts before fitting media or rendering Mermaid", async () => {
  const f = fixture({
    "doc.md": markdown('<div class="mermaid" data-diagram="good"></div>'),
  });
  const release = pendingCallback();
  const c4OptionCount = 22;
  let rendered = 0;
  /** @type {string[]} */
  const loaded = [];
  /** @type {PromiseWithResolvers<void>} */
  const pendingFonts = Promise.withResolvers();
  const wait = pendingFonts.promise;
  release.callback = pendingFonts.resolve;
  Object.defineProperty(f.w.document, "fonts", {
    value: {
      /**
       * @param {string} face
       * @returns {Promise<void>}
       */
      load(face) {
        loaded.push(face);
        return wait;
      },
      ready: wait,
    },
  });
  f.w.loadMermaid = async () => ({
    default: {
      initialize(config) {
        assert.equal(config.fontFamily, "Source Sans 3");
        /** @type {unknown} */
        const themeConfig = config;
        assert.ok(typeof themeConfig === "object" && themeConfig !== null && "themeVariables" in themeConfig);
        const { themeVariables } = themeConfig;
        assert.ok(typeof themeVariables === "object" && themeVariables !== null && "fontFamily" in themeVariables);
        assert.equal(themeVariables.fontFamily, "Source Sans 3");
        assert.match(requiredValue(config.themeCSS), /\.nodeLabel/u);
        assert.match(requiredValue(config.themeCSS), /font-weight:600/u);
        assert.deepEqual(config.sequence, {
          actorFontFamily: "Source Sans 3",
          messageFontFamily: "Source Sans 3",
          noteFontFamily: "Source Sans 3",
        });
        assert.deepEqual(config.journey, {
          taskFontFamily: "Source Sans 3",
          titleFontFamily: "Source Sans 3",
        });
        assert.equal(requiredValue(config.timeline).taskFontFamily, "Source Sans 3");
        const c4 = requiredValue(config.c4);
        assert.equal(Object.keys(c4).length, c4OptionCount);
        assert.ok(Object.values(c4).every((value) => value === "Source Sans 3"));
      },
      async render() {
        rendered++;
        return { svg: '<svg viewBox="0 0 100 100"></svg>' };
      },
    },
  });
  const pending = boot(f.w);
  await settle();
  assert.ok(
    loaded.some((face) => face.includes("Source Sans 3")),
    "UI font must load before Mermaid geometry"
  );
  assert.ok(
    loaded.some((face) => face.includes("STIX Two Math")),
    "native math font must load before Mermaid geometry"
  );
  assert.equal(rendered, 0);
  invokePending(release);
  const app = await pending;
  assert.equal(rendered, 1);
  app.dispose();
  f.dom.window.close();
});

await test("disposing during pending font readiness cannot attach media or diagrams", async () => {
  const f = fixture({
    "doc.md": markdown('<div class="mermaid" data-diagram="good"></div>'),
  });
  const release = pendingCallback();
  let renders = 0;
  /** @type {PromiseWithResolvers<void>} */
  const pendingFonts = Promise.withResolvers();
  const wait = pendingFonts.promise;
  release.callback = pendingFonts.resolve;
  Object.defineProperty(f.w.document, "fonts", {
    value: {
      load() {
        return wait;
      },
      ready: wait,
    },
  });
  f.w.loadMermaid = async () => {
    renders++;
    throw new Error("disposed renderer loaded");
  };
  const pending = boot(f.w);
  await settle();
  f.w.dispatchEvent(new f.w.Event("pagehide"));
  invokePending(release);
  await pending;
  assert.equal(renders, 0);
  assert.equal(f.w.document.querySelector(".media-viewer"), null);
  f.dom.window.close();
});

await test("latest theme wins during delayed Mermaid rendering and disposed pending loads cannot update the page", async () => {
  const f = fixture({
    "doc.md": markdown('<div class="mermaid" data-diagram="good"></div>'),
  });
  /** @type {string | undefined} */
  let current;
  let hold = false;
  /** @type {(() => void)[]} */
  const renders = [];
  const expectedRenders = 2;
  f.w.loadMermaid = async () => ({
    default: {
      initialize(options) {
        current = options.theme;
      },
      async render() {
        const result = {
          svg: `<svg data-rendered-theme="${current}" viewBox="0 0 100 100"></svg>`,
        };
        if (!hold) {
          return result;
        }
        return new Promise((resolve) => {
          renders.push(() => resolve(result));
        });
      },
    },
  });
  const app = await boot(f.w);
  hold = true;
  requiredHtml(f.w.document.querySelector("#theme-toggle")).click();
  await settle();
  requiredHtml(f.w.document.querySelector("#theme-toggle")).click();
  await settle();
  assert.equal(renders.length, expectedRenders);
  requiredValue(renders[1])();
  await settle();
  requiredValue(renders[0])();
  await settle();
  assert.equal(f.w.document.documentElement.dataset.theme, "light");
  assert.equal(requiredElement(f.w.document.querySelector("svg")).dataset.renderedTheme, "default");
  app.dispose();
  f.dom.window.close();

  const other = fixture({
    "doc.md": markdown('<div class="mermaid" data-diagram="good"></div>'),
  });
  const release = pendingCallback();
  let initialized = 0;
  other.w.loadMermaid = () =>
    new Promise((resolve) => {
      release.callback = () =>
        resolve({
          default: {
            initialize() {
              initialized++;
            },
            render() {
              throw new Error("disposed render reached");
            },
          },
        });
    });
  const pending = boot(other.w);
  await settle();
  other.w.dispatchEvent(new other.w.Event("pagehide"));
  invokePending(release);
  await pending;
  assert.equal(initialized, 0);
  assert.equal(other.w.document.querySelector("svg"), null);
  other.dom.window.close();
});

await test("boot renders selected markdown, revises local assets, follows internal links and cleans up", async () => {
  const f = fixture(
    {
      "doc.md": markdown(
        '<h1 id="top">Hello</h1><img src="api/raw?path=a.png"><img src="https://example.com/a.png"><a data-file="text.txt" href="?file=text.txt#top">Next</a>'
      ),
      "text.txt": {
        kind: "text",
        path: "text.txt",
        text: "literal <b>",
        url: "raw",
      },
    },
    [
      { kind: "file", name: "doc.md", path: "doc.md" },
      { kind: "file", name: "text.txt", path: "text.txt" },
    ]
  );
  const app = await boot(f.w);
  assert.equal(f.w.document.title, "workspace · Workspace media");
  assert.match(requiredElement(f.w.document.querySelector("img")).src, /revision=/u);
  assert.equal(requiredElement(f.w.document.querySelectorAll("img")[1]).src, "https://example.com/a.png");
  const link = requiredAnchor(f.w.document.querySelector("a[data-file]"));
  link.dispatchEvent(
    new f.w.MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
    })
  );
  assert.ok(f.w.document.querySelector("h1"));
  link.dispatchEvent(new f.w.MouseEvent("click", { bubbles: true, cancelable: true }));
  await settle();
  assert.equal(requiredElement(f.w.document.querySelector("pre > code")).textContent, "literal <b>");
  f.w.history.replaceState(null, "", "?file=doc.md#top");
  f.w.dispatchEvent(new f.w.PopStateEvent("popstate"));
  await settle();
  assert.ok(f.revealed.has(requiredHtml(f.w.document.querySelector("#top"))));
  f.w.dispatchEvent(new f.w.Event("pagehide"));
  const lastStream = f.streams.at(-1);
  assert.ok(lastStream, "Expected the viewer stream");
  assert.ok(lastStream.closed);
  app.dispose();
  f.dom.window.close();
});

await test("all standalone preview types, empty selection and file errors produce appropriate content", async () => {
  const f = fixture({ "doc.md": markdown("x") });
  const app = await boot(f.w);
  await runCases(
    Object.entries({
      audio: "audio",
      binary: "p",
      image: "img",
      pdf: "iframe",
      video: "video",
    }),
    async ([kind, selector]) => {
      f.w.fetch = async () => {
        throw new Error("The running viewer must retain its original fetch binding");
      };
      const other = fixture({
        "doc.md": {
          kind,
          name: "asset",
          path: "doc.md",
          url: "api/raw?path=asset",
        },
      });
      const viewer = await boot(other.w);
      assert.ok(other.w.document.querySelector(selector));
      viewer.dispose();
      other.dom.window.close();
    }
  );
  await app.navigate("");
  assert.match(requiredElement(f.w.document.querySelector("#panel")).textContent, /Choose a file/u);
  await app.navigate("missing");
  assert.match(requiredElement(f.w.document.querySelector(".error")).textContent, /undefined/u);
  app.dispose();
  f.dom.window.close();
});

await test("recursive tree expands, collapses descendants, selects files and surfaces unreadable folders", async () => {
  const files = {
    "doc.md": markdown("Hello"),
    "nested/doc.md": { ...markdown("Nested"), path: "nested/doc.md" },
  };
  let fail = false;
  const f = fixture(files, (path) => {
    if (path === "nested" && fail) {
      throw new Error("denied");
    }
    return path === ""
      ? [
          { kind: "directory", name: "nested", path: "nested" },
          { kind: "file", name: "doc.md", path: "doc.md" },
        ]
      : [{ kind: "file", name: "doc.md", path: "nested/doc.md" }];
  });
  const app = await boot(f.w);
  /** @param {string} selector */
  const click = async (selector) => {
    requiredHtml(f.w.document.querySelector(selector)).click();
    await settle();
  };
  await click(".folder");
  assert.equal(requiredElement(f.w.document.querySelector(".folder")).getAttribute("aria-expanded"), "true");
  await click(".children .entry");
  assert.equal(requiredElement(f.w.document.querySelector(".file-title")).textContent, "nested/doc.md");
  fail = true;
  await app.refresh();
  assert.match(requiredElement(f.w.document.querySelector("#tree .error")).textContent, /denied/u);
  await click(".folder");
  assert.equal(requiredElement(f.w.document.querySelector(".folder")).getAttribute("aria-expanded"), "false");
  app.dispose();
  f.dom.window.close();
});

await test("SSE recovers errors, ignores stale streams, coalesces refreshes and preserves status", async () => {
  const f = fixture({ "doc.md": markdown("Hello") });
  const reconnectStreamCount = 2;
  const minimumRefreshRequests = 5;
  const app = await boot(f.w);
  const [first] = f.streams;
  assert.ok(first, "Expected the initial watcher stream");
  app.subscribe();
  assert.equal(f.streams.length, 1);
  await first.emit("watch-error", JSON.stringify({ message: "failed" }));
  assert.equal(requiredElement(f.w.document.querySelector("#status")).textContent, "failed");
  await first.emit("watch-error", "invalid");
  assert.match(requiredElement(f.w.document.querySelector("#status")).textContent, /watcher failed/u);
  await first.emit("error");
  assert.ok(first.closed);
  const [reconnect] = f.timers;
  assert.ok(reconnect, "Expected the reconnect timer");
  reconnect();
  await first.emit("open");
  await first.emit("error");
  assert.equal(f.streams.length, reconnectStreamCount);
  const [, second] = f.streams;
  assert.ok(second, "Expected the reconnected watcher stream");
  await second.emit("open");
  assert.equal(requiredElement(f.w.document.querySelector("#status")).textContent, "Live");
  second.emitNow("change");
  second.emitNow("change");
  await settle();
  assert.ok(f.requests.length > minimumRefreshRequests);
  app.dispose();
  f.dom.window.close();
});

await test("mermaid success, syntax failure and loader failure are isolated to diagrams", async () => {
  await runCases(["success", "syntax", "loader"], async (mode) => {
    const f = fixture({
      "doc.md": markdown(`<div class="mermaid" data-diagram="${mode === "syntax" ? "bad" : "good"}"></div>`),
    });
    let drawn = 0;
    f.w.mediaViewers = () => ({
      complete: ignoreViewerEffect,
      diagram() {
        drawn++;
      },
      dispose: ignoreViewerEffect,
      image: ignoreViewerEffect,
    });
    if (mode === "loader") {
      f.w.loadMermaid = async () => {
        throw new Error("load failed");
      };
    }
    const app = await boot(f.w);
    if (mode === "success") {
      assert.equal(drawn, 1);
    } else {
      assert.ok(f.w.document.querySelector(".mermaid .error"));
    }
    app.dispose();
    f.dom.window.close();
  });
});

await test("startup failure and out of order navigation cannot replace current content", async () => {
  const f = fixture({ "doc.md": markdown("initial") });
  f.w.fetch = async () => new Response("unavailable", { status: 500 });
  const app = await boot(f.w);
  assert.equal(requiredElement(f.w.document.querySelector("#status")).textContent, "Unavailable");
  app.dispose();
  f.dom.window.close();
  const release = pendingCallback();
  const g = fixture({
    "doc.md": markdown("initial"),
    "old.md": () =>
      new Promise((resolve) => {
        release.callback = () => resolve(jsonResponse(markdown("OLD")));
      }),
  });
  const viewer = await boot(g.w);
  const pending = viewer.navigate("old.md");
  await settle();
  await viewer.navigate("doc.md");
  invokePending(release);
  await pending;
  assert.ok(!requiredElement(g.w.document.querySelector("#panel")).textContent.includes("OLD"));
  viewer.dispose();
  g.dom.window.close();
});

function mediaFixture() {
  const f = fixture();
  const d = f.w.document;
  const image = d.createElement("img");
  image.src = "api/raw?path=image&revision=2";
  image.alt = "Example";
  Object.defineProperties(image, {
    complete: { value: true },
    naturalHeight: { value: FIXTURE_IMAGE_HEIGHT },
    naturalWidth: { value: FIXTURE_IMAGE_WIDTH },
  });
  requiredElement(d.querySelector("#panel")).append(image);
  Object.defineProperty(f.w.HTMLElement.prototype, "clientWidth", {
    get() {
      return FIXTURE_VIEWPORT_WIDTH;
    },
  });
  Object.defineProperty(f.w.HTMLElement.prototype, "clientHeight", {
    get() {
      return FIXTURE_VIEWPORT_HEIGHT;
    },
  });
  return Object.assign(f, { image });
}

await test("media controls change only media dimensions, clamp limits, preserve pan and modal state", () => {
  const panLeft = 100;
  const zoomInSteps = 20;
  const zoomOutSteps = 30;
  const f = mediaFixture();
  /** @type {import("../../web/media.js").MediaState} */
  const state = { expanded: null, items: new Map() };
  const viewers = mediaViewers(state, f.w);
  viewers.image(f.image);
  viewers.complete();
  /**
   * @param {string} name
   * @returns {HTMLButtonElement}
   */
  const button = (name) => requiredButton(f.w.document.querySelector(`[aria-label="${name}"]`));
  button("Zoom in Example").click();
  assert.equal(requiredElement(f.w.document.querySelector("output")).textContent, "125%");
  const viewport = requiredHtml(f.w.document.querySelector(".media-viewport"));
  viewport.scrollLeft = panLeft;
  viewport.scrollTop = 20;
  viewport.dispatchEvent(new f.w.Event("scroll"));
  assert.equal(requiredValue([...state.items.values()][0]).left, panLeft);
  for (let n = 0; n < zoomInSteps; n++) {
    button("Zoom in Example").click();
  }
  assert.equal(requiredElement(f.w.document.querySelector("output")).textContent, "800%");
  for (let n = 0; n < zoomOutSteps; n++) {
    button("Zoom out Example").click();
  }
  assert.equal(requiredElement(f.w.document.querySelector("output")).textContent, "25%");
  button("Fit Example").click();
  assert.equal(viewport.scrollLeft, 0);
  button("Expand Example").click();
  assert.ok(f.w.document.querySelector(".media-dialog"));
  assert.ok(state.expanded);
  requiredDialog(f.w.document.querySelector(".media-dialog")).dispatchEvent(
    new f.w.Event("cancel", { cancelable: true })
  );
  assert.equal(state.expanded, null);
  button("Expand Example").click();
  button("Close expanded view").click();
  assert.equal(f.w.document.activeElement, button("Expand Example"));
  button("Expand Example").click();
  viewers.dispose(true);
  assert.ok(state.expanded);
  assert.equal(f.disconnects, 1);
  f.dom.window.close();
});

await test("SVG fallback, linked images, deferred loads, stale media and pruning clean up", () => {
  const f = mediaFixture();
  const state = { expanded: "stale", items: new Map([["stale", { left: 0, top: 0, zoom: 3 }]]) };
  const link = f.w.document.createElement("a");
  f.image.replaceWith(link);
  link.append(f.image);
  const viewers = mediaViewers(state, f.w);
  viewers.image(f.image);
  assert.equal(f.w.document.querySelector(".media-canvas a"), link);
  const svg = f.w.document.createElementNS("http://www.w3.org/2000/svg", "svg");
  Object.defineProperties(svg, {
    height: { value: { baseVal: { value: 250 } } },
    width: { value: { baseVal: { value: 500 } } },
  });
  requiredElement(f.w.document.querySelector("#panel")).append(svg);
  viewers.diagram(svg, 0);
  const svg2 = requiredSvg(svg.cloneNode());
  svg2.setAttribute("viewBox", "0 0 100 50");
  requiredElement(f.w.document.querySelector("#panel")).append(svg2);
  viewers.diagram(svg2, 1);
  const loading = f.w.document.createElement("img");
  Object.defineProperty(loading, "complete", { value: false });
  requiredElement(f.w.document.querySelector("#panel")).append(loading);
  viewers.image(loading);
  loading.dispatchEvent(new f.w.Event("load"));
  viewers.complete();
  assert.ok(!state.items.has("stale"));
  assert.equal(state.expanded, null);
  const expand = requiredButton(f.w.document.querySelector('[aria-label="Expand Mermaid diagram"]'));
  expand.click();
  requiredHtml(f.w.document.querySelector('[aria-label="Expand Example"]')).click();
  assert.equal(f.w.document.querySelectorAll(".media-dialog").length, 1);
  viewers.dispose();
  loading.dispatchEvent(new f.w.Event("load"));
  f.dom.window.close();
});

await test("unreadable root tree leaves the selected preview usable and shows the directory error", async () => {
  const f = fixture({ "doc.md": markdown("<h1>Visible preview</h1>") }, () => {
    throw new Error("directory denied");
  });
  const app = await boot(f.w);
  assert.match(requiredElement(f.w.document.querySelector("#tree")).textContent, /directory denied/u);
  assert.equal(requiredElement(f.w.document.querySelector("h1")).textContent, "Visible preview");
  app.dispose();
  f.dom.window.close();
});

await test("dispose during pending navigation cannot reopen streams or change the document", async () => {
  const release = pendingCallback();
  const f = fixture({
    "delayed.md": () =>
      new Promise((resolve) => {
        release.callback = () => resolve(jsonResponse(markdown("late")));
      }),
    "doc.md": markdown("current"),
  });
  const app = await boot(f.w);
  const pending = app.navigate("delayed.md");
  await settle();
  const before = requiredElement(f.w.document.querySelector("#panel")).innerHTML;
  app.dispose();
  invokePending(release);
  await pending;
  assert.equal(f.streams.length, 1);
  assert.ok(f.streams.every((stream) => stream.closed));
  assert.equal(requiredElement(f.w.document.querySelector("#panel")).innerHTML, before);
  await app.navigate("doc.md");
  await app.refresh();
  app.subscribe(true);
  assert.equal(f.streams.length, 1);
  f.dom.window.close();
});
await test("pagehide during pending startup cannot render content or create a subscription", async () => {
  const release = pendingCallback();
  const f = fixture({ "doc.md": markdown("late") });
  const original = f.w.fetch;
  f.w.fetch = (route) =>
    route === "api/info"
      ? new Promise((resolve) => {
          release.callback = () => resolve(jsonResponse({ root: "/late/workspace" }));
        })
      : original(route);
  const pending = boot(f.w);
  await settle();
  f.w.dispatchEvent(new f.w.Event("pagehide"));
  invokePending(release);
  const app = await pending;
  assert.equal(f.streams.length, 0);
  assert.equal(requiredElement(f.w.document.querySelector("#workspace")).textContent, "");
  assert.equal(requiredElement(f.w.document.querySelector("#panel")).innerHTML, "");
  app.dispose();
  f.dom.window.close();
});

await test("live tree replacement preserves scrolling performed while its directory request is pending", async () => {
  let pause = false;
  const release = pendingCallback();
  const f = fixture({ "doc.md": markdown("current") });
  const original = f.w.fetch;
  f.w.fetch = (route, options) =>
    pause && stringRoute(route).startsWith("api/tree?")
      ? new Promise((resolve) => {
          release.callback = () => resolve(jsonResponse({ entries: [] }));
        })
      : original(route, options);
  const app = await boot(f.w);
  const userScroll = 90;
  const nav = requiredElement(f.w.document.querySelector("nav"));
  nav.scrollTop = 40;
  pause = true;
  const pending = app.refresh();
  await settle();
  nav.scrollTop = userScroll;
  invokePending(release);
  await pending;
  assert.equal(nav.scrollTop, userScroll);
  app.dispose();
  f.dom.window.close();
});
await test("disposing pending Mermaid imports and renders ignores late resolution and errors", async () => {
  await runCases(["load", "render"], async (mode) => {
    const release = pendingCallback();
    let initialize = 0;
    const f = fixture({
      "doc.md": markdown('<div class="mermaid" data-diagram="good"></div>'),
    });
    const renderer = {
      initialize() {
        initialize++;
      },
      render: () =>
        new Promise((resolve, reject) => {
          release.callback = () => reject(new Error("late syntax"));
        }),
    };
    f.w.loadMermaid =
      mode === "load"
        ? () =>
            new Promise((resolve) => {
              release.callback = () => resolve({ default: renderer });
            })
        : async () => ({ default: renderer });
    const pending = boot(f.w);
    await settle();
    f.w.dispatchEvent(new f.w.Event("pagehide"));
    const before = requiredElement(f.w.document.querySelector("#panel")).innerHTML;
    invokePending(release);
    const app = await pending;
    assert.equal(requiredElement(f.w.document.querySelector("#panel")).innerHTML, before);
    assert.equal(f.streams.length, 0);
    assert.equal(initialize, mode === "load" ? 0 : 1);
    app.dispose();
    f.dom.window.close();
  });
});

await test("highlighted text renders trusted token markup and keeps exact source for copy", async () => {
  const text = 'def answer():\n\treturn "test"\n';
  const tokens =
    '<span class="k">def</span> answer():\n\t<span class="k">return</span> <span class="s">"test"</span>\n';
  const html = `<pre class="chroma"><code class="language-python">${tokens}</code></pre>`;
  const f = fixture({
    "doc.md": {
      html,
      kind: "text",
      path: "doc.md",
      text,
      url: "api/raw?path=doc.md",
    },
  });
  /** @type {string[]} */
  const copies = [];
  Object.defineProperty(f.w.navigator, "clipboard", {
    configurable: true,
    value: {
      /** @param {string} value */
      async writeText(value) {
        copies.push(value);
      },
    },
  });
  const app = await boot(f.w);
  const code = f.w.document.querySelector("#panel pre > code");
  assert.ok(code, "text previews use a code element for highlighted tokens");
  assert.equal(requiredElement(code.parentElement).classList.contains("chroma"), true);
  assert.equal(code.innerHTML, tokens);
  assert.equal(code.textContent, text);
  requiredHtml(f.w.document.querySelector("[data-copy-code]")).click();
  await settle();
  assert.deepEqual(copies, [text]);
  app.dispose();
  f.dom.window.close();
});

await test("text without highlighted HTML stays escaped plaintext with exact whitespace", async () => {
  const text = '<script>\n\tprint("plain")\n</script>\n';
  const f = fixture({
    "doc.md": {
      kind: "text",
      path: "doc.md",
      text,
      url: "api/raw?path=doc.md",
    },
  });
  const app = await boot(f.w);
  const code = f.w.document.querySelector("#panel pre > code");
  assert.ok(code, "unhighlighted source remains a code block");
  assert.equal(code.textContent, text);
  assert.equal(code.querySelector("script"), null);
  app.dispose();
  f.dom.window.close();
});

await test("Ctrl+K and the visible trigger open the finder and focus its query, while Meta+K does nothing", async () => {
  await runCases(
    [{ metaKey: true }, { ctrlKey: true, metaKey: true }, { metaKey: true, shiftKey: true }],
    async (init) => {
      const f = fixture({ "doc.md": markdown("Finder fixture") });
      const app = await boot(f.w);
      const event = new f.w.KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "k",
        ...init,
      });
      f.w.document.dispatchEvent(event);
      assert.equal(
        requiredDialog(f.w.document.querySelector("#file-finder")).open,
        false,
        `${JSON.stringify(init)} must not open the finder`
      );
      assert.equal(event.defaultPrevented, false);
      app.dispose();
      f.dom.window.close();
    }
  );
  /** @type {readonly ((document: Document) => void)[]} */
  const openActions = [
    (document) =>
      document.dispatchEvent(
        new (requiredValue(document.defaultView).KeyboardEvent)("keydown", {
          bubbles: true,
          cancelable: true,
          ctrlKey: true,
          key: "k",
        })
      ),
    (document) => requiredButton(document.querySelector("#search-files")).click(),
  ];
  await runCases(openActions, async (open) => {
    const f = fixture({ "doc.md": markdown("Finder fixture") });
    const app = await boot(f.w);
    open(f.w.document);
    const dialog = requiredDialog(f.w.document.querySelector("#file-finder"));
    assert.equal(dialog.open, true);
    assert.equal(f.w.document.activeElement, f.w.document.querySelector("#file-finder-query"));
    requiredHtml(f.w.document.querySelector("#file-finder-close")).click();
    app.dispose();
    f.dom.window.close();
  });
});

// @scenario specs/behaviours/file-finder.feature: A search query longer than 256 characters is refused before it is sent
await test("finder prompts on an empty query, reports partial matches, and navigates by keyboard", async () => {
  const expectedSearchCount = 2;
  const f = fixture({
    "doc.md": markdown("Finder fixture"),
    "hidden-folder/deep.py": {
      kind: "text",
      path: "hidden-folder/deep.py",
      text: "print('found')\n",
      url: "api/raw?path=hidden-folder/deep.py",
    },
  });
  /** @type {{route: string, signal: AbortSignal}[]} */
  const requests = [];
  const originalFetch = f.w.fetch;
  f.w.fetch = async (route, options) => {
    if (stringRoute(route).startsWith("api/search?")) {
      assert.ok(options?.signal, "Expected cancellable search request");
      requests.push({ route: stringRoute(route), signal: options.signal });
      return jsonResponse({
        entries: [{ name: "deep.py", path: "hidden-folder/deep.py" }],
        incomplete: true,
      });
    }
    return originalFetch(route, options);
  };
  const app = await boot(f.w);
  requiredHtml(f.w.document.querySelector("#search-files")).click();
  const status = requiredElement(f.w.document.querySelector("#file-finder-status"));
  assert.match(status.textContent, /type/iu);
  const input = requiredInput(f.w.document.querySelector("#file-finder-query"));
  input.value = "x".repeat(MAX_SEARCH_QUERY_RUNES + 1);
  input.dispatchEvent(new f.w.Event("input", { bubbles: true }));
  await f.advanceTimers();
  assert.match(status.textContent, /256/u);
  assert.equal(requests.length, 0, "overlong searches are rejected before fetch");
  input.value = "😀".repeat(MAX_SEARCH_QUERY_RUNES);
  input.dispatchEvent(new f.w.Event("input", { bubbles: true }));
  await f.advanceTimers();
  assert.equal(requests.length, 1, "256 Unicode runes fit the server limit");
  assert.equal(
    new URL(requiredValue(requests[0]).route, f.w.location.href).searchParams.get("q"),
    "😀".repeat(MAX_SEARCH_QUERY_RUNES)
  );
  input.value = "😀".repeat(MAX_SEARCH_QUERY_RUNES + 1);
  input.dispatchEvent(new f.w.Event("input", { bubbles: true }));
  await f.advanceTimers();
  assert.match(status.textContent, /256/u);
  assert.equal(requests.length, 1, "257 Unicode runes are rejected");
  input.value = "deep";
  input.dispatchEvent(new f.w.Event("input", { bubbles: true }));
  await f.advanceTimers();
  assert.equal(requests.length, expectedSearchCount);
  assert.equal(new URL(requiredValue(requests[1]).route, f.w.location.href).searchParams.get("q"), "deep");
  const result = requiredElement(f.w.document.querySelector('[role="option"]'));
  assert.match(result.textContent, /deep\.py/u);
  assert.match(status.textContent, /incomplete|partial/iu);
  input.dispatchEvent(new f.w.KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" }));
  input.dispatchEvent(new f.w.KeyboardEvent("keydown", { bubbles: true, key: "Enter" }));
  await settle();
  assert.equal(f.w.location.search, "?file=hidden-folder%2Fdeep.py");
  assert.equal(requiredDialog(f.w.document.querySelector("#file-finder")).open, false);
  app.dispose();
  f.dom.window.close();
});

// @scenario specs/behaviours/file-finder.feature: A search response that arrives after the query changed is ignored
await test("finder debounces and ignores an obsolete response, while errors stay in the dialog", async () => {
  const releaseOld = pendingCallback();
  const f = fixture({ "doc.md": markdown("Finder fixture") });
  const originalFetch = f.w.fetch;
  /** @type {{query: string | null, signal: AbortSignal}[]} */
  const calls = [];
  f.w.fetch = async (route, options) => {
    if (!stringRoute(route).startsWith("api/search?")) {
      return originalFetch(route, options);
    }
    const query = new URL(stringRoute(route), f.w.location.href).searchParams.get("q");
    assert.ok(options?.signal, "Expected cancellable search request");
    calls.push({ query, signal: options.signal });
    if (query === "old") {
      return new Promise((resolve) => {
        releaseOld.callback = () =>
          resolve(
            jsonResponse({
              entries: [{ name: "old.py", path: "old.py" }],
              incomplete: false,
            })
          );
      });
    }
    if (query === "missing") {
      return jsonResponse({ entries: [], incomplete: false });
    }
    if (query === "failure") {
      return new Response("search denied", { status: 500 });
    }
    return jsonResponse({
      entries: [{ name: "new.go", path: "new.go" }],
      incomplete: false,
    });
  };
  const app = await boot(f.w);
  requiredHtml(f.w.document.querySelector("#search-files")).click();
  const input = requiredInput(f.w.document.querySelector("#file-finder-query"));
  input.value = "old";
  input.dispatchEvent(new f.w.Event("input", { bubbles: true }));
  assert.equal(calls.length, 0, "the finder waits for the 150 ms debounce");
  await f.advanceTimers();
  assert.equal(calls.length, 1);
  input.value = "new";
  input.dispatchEvent(new f.w.Event("input", { bubbles: true }));
  await f.advanceTimers();
  assert.equal(requiredValue(calls[0]).signal.aborted, true);
  invokePending(releaseOld);
  await settle();
  assert.equal(requiredElement(f.w.document.querySelector('[role="option"]')).textContent, "new.go");
  input.value = "missing";
  input.dispatchEvent(new f.w.Event("input", { bubbles: true }));
  await f.advanceTimers();
  assert.match(requiredElement(f.w.document.querySelector("#file-finder-status")).textContent, /no matching/iu);
  assert.equal(f.w.document.querySelectorAll('[role="option"]').length, 0);
  input.value = "failure";
  input.dispatchEvent(new f.w.Event("input", { bubbles: true }));
  await f.advanceTimers();
  assert.match(requiredElement(f.w.document.querySelector("#file-finder-status")).textContent, /search denied/u);
  app.dispose();
  f.dom.window.close();
});

await test("Enter on a finder control does not activate the query selection", async () => {
  const f = fixture({
    "alpha.py": {
      kind: "text",
      path: "alpha.py",
      text: 'print("alpha")\n',
      url: "api/raw?path=alpha.py",
    },
    "doc.md": markdown("Finder fixture"),
  });
  const originalFetch = f.w.fetch;
  f.w.fetch = async (route, options) => {
    if (stringRoute(route).startsWith("api/search?")) {
      return jsonResponse({
        entries: [{ name: "alpha.py", path: "alpha.py" }],
        incomplete: false,
      });
    }
    return originalFetch(route, options);
  };
  const app = await boot(f.w);
  const originalSearch = f.w.location.search;
  requiredHtml(f.w.document.querySelector("#search-files")).click();
  const input = requiredInput(f.w.document.querySelector("#file-finder-query"));
  input.value = "alpha";
  input.dispatchEvent(new f.w.Event("input", { bubbles: true }));
  await f.advanceTimers();
  await settle();
  const close = requiredButton(f.w.document.querySelector("#file-finder-close"));
  close.focus();
  close.dispatchEvent(
    new f.w.KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Enter",
    })
  );
  await settle();
  assert.equal(
    requiredDialog(f.w.document.querySelector("#file-finder")).open,
    true,
    "the document handler leaves focused dialog controls to their native action"
  );
  assert.equal(f.w.location.search, originalSearch);
  app.dispose();
  f.dom.window.close();
});

// @scenario specs/behaviours/file-finder.feature: Escape closes the finder and returns focus to the control that opened it
await test("Escape closes the finder and restores focus to its opener", async () => {
  const f = fixture({ "doc.md": markdown("Finder fixture") });
  const opener = requiredButton(f.w.document.querySelector("#search-files"));
  const app = await boot(f.w);
  opener.focus();
  opener.click();
  const dialog = requiredDialog(f.w.document.querySelector("#file-finder"));
  assert.equal(dialog.open, true, "the visible trigger opens the dialog");
  dialog.dispatchEvent(
    new f.w.KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Escape",
    })
  );
  assert.equal(dialog.open, false);
  assert.equal(f.w.document.activeElement, opener);
  app.dispose();
  f.dom.window.close();
});

await test("late finder responses cannot update a closed or disposed dialog", async () => {
  await runCases(["button", "escape", "dispose"], async (closeWith) => {
    const releaseResponse = pendingCallback();
    /** @type {{signal?: AbortSignal}} */
    const request = {};
    const f = fixture({ "doc.md": markdown("Finder fixture") });
    const originalFetch = f.w.fetch;
    f.w.fetch = async (route, options) => {
      if (!stringRoute(route).startsWith("api/search?")) {
        return originalFetch(route);
      }
      assert.ok(options?.signal, "Expected cancellable search request");
      request.signal = options.signal;
      return new Promise((resolve) => {
        releaseResponse.callback = () =>
          resolve(
            jsonResponse({
              entries: [{ name: "late.py", path: "late.py" }],
              incomplete: false,
            })
          );
      });
    };

    const app = await boot(f.w);
    const dialog = requiredDialog(f.w.document.querySelector("#file-finder"));
    const input = requiredInput(f.w.document.querySelector("#file-finder-query"));
    requiredHtml(f.w.document.querySelector("#search-files")).click();
    input.value = "late";
    input.dispatchEvent(new f.w.Event("input", { bubbles: true }));
    await f.advanceTimers();
    assert.equal(typeof releaseResponse.callback, "function");
    assert.equal(requiredElement(f.w.document.querySelector("#file-finder-status")).textContent, "Searching…");

    if (closeWith === "button") {
      requiredHtml(f.w.document.querySelector("#file-finder-close")).click();
    } else if (closeWith === "escape") {
      dialog.dispatchEvent(
        new f.w.KeyboardEvent("keydown", {
          bubbles: true,
          cancelable: true,
          key: "Escape",
        })
      );
    } else {
      app.dispose();
    }

    assert.equal(requiredValue(request.signal).aborted, true, `${closeWith} aborts the request`);
    assert.equal(dialog.open, false, `${closeWith} closes the finder`);

    if (closeWith !== "dispose") {
      requiredHtml(f.w.document.querySelector("#search-files")).click();
      assert.equal(dialog.open, true, "the finder can reopen before the old response arrives");
    }
    const expectedStatus = requiredElement(f.w.document.querySelector("#file-finder-status")).textContent;
    invokePending(releaseResponse);
    await settle();
    await settle();

    assert.equal(dialog.open, closeWith !== "dispose");
    assert.equal(
      requiredElement(f.w.document.querySelector("#file-finder-status")).textContent,
      expectedStatus,
      `${closeWith} ignores the late response status`
    );
    assert.equal(
      f.w.document.querySelectorAll('[role="option"]').length,
      0,
      `${closeWith} ignores late result entries`
    );
    app.dispose();
    f.dom.window.close();
  });
});

/**
 * @param {Pick<FixtureWindow, "document">} w
 * @returns {string | undefined}
 */
function sidebarState(w) {
  return requiredHtml(w.document.querySelector(".layout")).dataset.sidebar;
}
/**
 * @param {Pick<FixtureWindow, "KeyboardEvent">} w
 * @param {KeyboardEventInit} init
 * @returns {KeyboardEvent}
 */
function keyboard(w, init) {
  return new w.KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    key: "b",
    ...init,
  });
}
/**
 * @param {Pick<FixtureWindow, "navigator">} w
 * @param {string} platform
 */
function setPlatform(w, platform) {
  Object.defineProperty(w.navigator, "platform", { value: platform });
}
const sidebarPlatforms = [
  { acting: "metaKey", ignored: "ctrlKey", platform: "MacIntel" },
  { acting: "ctrlKey", ignored: "metaKey", platform: "Win32" },
];

// @scenario specs/behaviours/explorer-sidebar.feature: The header button names the next action and reports the sidebar state
await test("sidebar restores a saved hidden or shown choice and defaults to shown without usable storage", async () => {
  await runCases(
    [
      {
        expanded: "false",
        label: "Show sidebar",
        saved: "hidden",
        state: "collapsed",
      },
      { expanded: "true", label: "Hide sidebar", saved: "shown", state: "shown" },
      { expanded: "true", label: "Hide sidebar", saved: null, state: "shown" },
      {
        expanded: "true",
        label: "Hide sidebar",
        saved: "collapsed",
        state: "shown",
      },
      { denied: true, expanded: "true", label: "Hide sidebar", state: "shown" },
    ],
    async (scenario) => {
      const f = fixture({ "doc.md": markdown("Sidebar fixture") });
      if (scenario.saved) {
        f.w.localStorage.setItem("media-glance.sidebar", scenario.saved);
      }
      if (scenario.denied) {
        Object.defineProperty(f.w, "localStorage", {
          get() {
            throw new Error("storage denied");
          },
        });
      }
      const app = await boot(f.w);
      const button = requiredHtml(f.w.document.querySelector("#sidebar-toggle"));
      assert.equal(sidebarState(f.w), scenario.state);
      assert.equal(button.textContent, scenario.label);
      assert.equal(button.getAttribute("aria-expanded"), scenario.expanded);
      app.dispose();
      f.dom.window.close();
    }
  );
});

// @scenario specs/behaviours/explorer-sidebar.feature: A hidden sidebar stays hidden after the page reloads
await test("the sidebar button toggles, persists the choice across reloads, and keeps working when writes are denied", async () => {
  await runCases([{ deniedWrite: false }, { deniedWrite: true }], async (scenario) => {
    const f = fixture({ "doc.md": markdown("Sidebar fixture") });
    if (scenario.deniedWrite) {
      Object.defineProperty(f.w, "localStorage", {
        value: {
          getItem() {
            return null;
          },
          setItem() {
            throw new Error("storage quota");
          },
        },
      });
    }
    const app = await boot(f.w);
    const button = requiredHtml(f.w.document.querySelector("#sidebar-toggle"));
    button.click();
    await settle();
    assert.equal(sidebarState(f.w), "collapsed");
    assert.equal(button.textContent, "Show sidebar");
    assert.equal(button.getAttribute("aria-expanded"), "false");
    if (!scenario.deniedWrite) {
      assert.equal(f.w.localStorage.getItem("media-glance.sidebar"), "hidden");
    }
    button.click();
    assert.equal(sidebarState(f.w), "shown");
    assert.equal(button.textContent, "Hide sidebar");
    assert.equal(button.getAttribute("aria-expanded"), "true");
    if (!scenario.deniedWrite) {
      assert.equal(f.w.localStorage.getItem("media-glance.sidebar"), "shown");
    }
    button.click();
    app.dispose();
    const reopened = await boot(f.w);
    assert.equal(
      sidebarState(f.w),
      scenario.deniedWrite ? "shown" : "collapsed",
      "a saved hidden choice survives a reload"
    );
    reopened.dispose();
    f.dom.window.close();
  });
});

await test("Cmd+B on macOS and Ctrl+B elsewhere toggle the sidebar and prevent default only when they act", async () => {
  await runCases(sidebarPlatforms, async ({ platform, acting, ignored }) => {
    const f = fixture({ "doc.md": markdown("Sidebar fixture") });
    setPlatform(f.w, platform);
    const app = await boot(f.w);
    const wrong = keyboard(f.w, { [ignored]: true });
    f.w.document.dispatchEvent(wrong);
    assert.equal(sidebarState(f.w), "shown", `${platform} ignores ${ignored}`);
    assert.equal(wrong.defaultPrevented, false);
    const event = keyboard(f.w, { [acting]: true });
    f.w.document.dispatchEvent(event);
    assert.equal(sidebarState(f.w), "collapsed", `${platform} acts on ${acting}`);
    assert.equal(event.defaultPrevented, true);
    f.w.document.dispatchEvent(keyboard(f.w, { [acting]: true }));
    assert.equal(sidebarState(f.w), "shown");
    app.dispose();
    f.dom.window.close();
  });
});

// @scenario specs/behaviours/explorer-sidebar.feature: The sidebar shortcut does nothing in these situations
await test("the sidebar shortcut ignores other modifiers and other keys", async () => {
  await runCases(sidebarPlatforms, async ({ platform, acting }) => {
    const f = fixture({ "doc.md": markdown("Sidebar fixture") });
    setPlatform(f.w, platform);
    const app = await boot(f.w);
    for (const init of [
      {},
      { [acting]: true, altKey: true },
      { [acting]: true, shiftKey: true },
      { ctrlKey: true, metaKey: true },
      { [acting]: true, key: "x" },
    ]) {
      const event = keyboard(f.w, init);
      f.w.document.dispatchEvent(event);
      assert.equal(sidebarState(f.w), "shown", JSON.stringify(init));
      assert.equal(event.defaultPrevented, false, JSON.stringify(init));
    }
    app.dispose();
    f.dom.window.close();
  });
});

// @scenario specs/behaviours/explorer-sidebar.feature: The sidebar shortcut does nothing in these situations
await test("the sidebar shortcut yields to an open file finder and to editable text", async () => {
  const f = fixture({ "doc.md": markdown("Sidebar fixture") });
  const app = await boot(f.w);
  f.w.document.dispatchEvent(
    new f.w.KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      key: "k",
    })
  );
  assert.equal(requiredDialog(f.w.document.querySelector("#file-finder")).open, true);
  const finderEvent = keyboard(f.w, { ctrlKey: true });
  f.w.document.dispatchEvent(finderEvent);
  assert.equal(sidebarState(f.w), "shown");
  assert.equal(finderEvent.defaultPrevented, false);
  requiredHtml(f.w.document.querySelector("#file-finder-close")).click();
  const textarea = f.w.document.createElement("textarea");
  const editable = f.w.document.createElement("div");
  editable.setAttribute("contenteditable", "true");
  const locked = f.w.document.createElement("div");
  locked.setAttribute("contenteditable", "false");
  f.w.document.body.append(textarea, editable, locked);
  for (const target of [requiredElement(f.w.document.querySelector("#file-finder-query")), textarea, editable]) {
    const event = keyboard(f.w, { ctrlKey: true });
    target.dispatchEvent(event);
    assert.equal(sidebarState(f.w), "shown");
    assert.equal(event.defaultPrevented, false);
  }
  const lockedEvent = keyboard(f.w, { ctrlKey: true });
  locked.dispatchEvent(lockedEvent);
  assert.equal(sidebarState(f.w), "collapsed", "non-editable content acts");
  assert.equal(lockedEvent.defaultPrevented, true);
  app.dispose();
  f.dom.window.close();
});

await test("disposed sidebar controls cannot toggle, persist, or prevent shortcuts", async () => {
  const f = fixture({ "doc.md": markdown("Sidebar fixture") });
  const app = await boot(f.w);
  app.dispose();
  requiredHtml(f.w.document.querySelector("#sidebar-toggle")).click();
  assert.equal(sidebarState(f.w), "shown", "disposed button must stop reacting");
  assert.equal(f.w.localStorage.getItem("media-glance.sidebar"), null);
  const event = keyboard(f.w, { ctrlKey: true });
  f.w.document.dispatchEvent(event);
  assert.equal(sidebarState(f.w), "shown", "disposed shortcut must stop reacting");
  assert.equal(event.defaultPrevented, false);
  f.dom.window.close();
});

const widthKey = "media-glance.sidebar-width";
/**
 * @param {Pick<FixtureWindow, "document">} w
 * @returns {string}
 */
function resizerWidth(w) {
  return requiredHtml(w.document.querySelector(".layout")).style.getPropertyValue("--sidebar-width");
}
/**
 * @param {Pick<FixtureWindow, "PointerEvent">} w
 * @param {string} type
 * @param {PointerEventInit} init
 * @returns {PointerEvent}
 */
function pointerEvent(w, type, init = {}) {
  return new w.PointerEvent(type, {
    bubbles: true,
    button: 0,
    cancelable: true,
    isPrimary: true,
    pointerId: FIXTURE_POINTER_ID,
    ...init,
  });
}
/**
 * @param {Pick<FixtureWindow, "KeyboardEvent">} w
 * @param {string} key
 * @param {KeyboardEventInit} init
 * @returns {KeyboardEvent}
 */
function keyEvent(w, key, init = {}) {
  return new w.KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    key,
    ...init,
  });
}
/**
 * @param {Pick<FixtureWindow, "HTMLElement">} w
 * @param {{readonly releaseThrows?: boolean}} options
 * @returns {PointerCaptureLog}
 */
function stubPointerCapture(w, { releaseThrows = false } = {}) {
  /** @type {{captured: number[], released: number[]}} */
  const log = { captured: [], released: [] };
  w.HTMLElement.prototype.setPointerCapture = function setPointerCapture(id) {
    log.captured.push(id);
  };
  w.HTMLElement.prototype.releasePointerCapture = function releasePointerCapture(id) {
    if (releaseThrows) {
      throw new Error("NotFoundError");
    }
    log.released.push(id);
  };
  return log;
}
/**
 * @param {{readonly saved?: string, readonly denied?: boolean, readonly narrow?: boolean, readonly releaseThrows?: boolean}} options
 * @returns {Promise<{app: Awaited<ReturnType<typeof boot>>, capture: PointerCaptureLog, f: FrontendFixture,
 *   handle: HTMLElement, layout: HTMLElement, w: FixtureWindow}>}
 */
async function resizerApp({ saved, denied = false, narrow = false, releaseThrows = false } = {}) {
  const f = fixture({ "doc.md": markdown("Resizer fixture") });
  const capture = stubPointerCapture(f.w, { releaseThrows });
  if (saved !== undefined) {
    f.w.localStorage.setItem(widthKey, saved);
  }
  if (denied) {
    Object.defineProperty(f.w, "localStorage", {
      get() {
        throw new Error("storage denied");
      },
    });
  }
  if (narrow) {
    f.w.matchMedia = (query) => ({ matches: query === "(max-width: 700px)" });
  }
  const app = await boot(f.w);
  return {
    app,
    capture,
    f,
    handle: requiredHtml(f.w.document.querySelector("#sidebar-resizer")),
    layout: requiredHtml(f.w.document.querySelector(".layout")),
    w: f.w,
  };
}

await test("sidebar resizer restores a saved width within the limits and uses the default for invalid values", async () => {
  await runCases(
    [
      { now: "300", saved: "300", width: "300px" },
      { now: "614", saved: "9999", width: "614px" },
      { now: "176", saved: "5", width: "176px" },
      { now: "272", saved: "wide", width: "" },
      { now: "272", width: "" },
    ],
    async (scenario) => {
      const { f, app, handle } = await resizerApp({ saved: scenario.saved });
      assert.equal(resizerWidth(f.w), scenario.width, `saved ${scenario.saved}`);
      assert.equal(handle.getAttribute("aria-valuenow"), scenario.now);
      assert.equal(handle.getAttribute("aria-valuemin"), "176");
      assert.equal(handle.getAttribute("aria-valuemax"), "614");
      app.dispose();
      f.dom.window.close();
    }
  );
});

await test("sidebar resizer reports the 11rem default on narrow viewports when no width is saved", async () => {
  const { f, app, handle } = await resizerApp({ narrow: true });
  assert.equal(resizerWidth(f.w), "");
  assert.equal(handle.getAttribute("aria-valuenow"), "176");
  app.dispose();
  f.dom.window.close();
});

await test("sidebar resizer keeps working for this tab when storage is denied", async () => {
  const { f, app, handle } = await resizerApp({ denied: true });
  const { w } = f;
  assert.equal(resizerWidth(w), "");
  handle.dispatchEvent(pointerEvent(w, "pointerdown", { clientX: 272 }));
  handle.dispatchEvent(pointerEvent(w, "pointermove", { clientX: 300 }));
  handle.dispatchEvent(pointerEvent(w, "pointerup", { clientX: 300 }));
  assert.equal(resizerWidth(w), "300px");
  app.dispose();
  f.dom.window.close();
});

await test("sidebar resizer follows a pointer drag, marks the layout while dragging, and saves the width on release", async () => {
  const { f, app, handle, layout, capture } = await resizerApp();
  const { w } = f;
  handle.dispatchEvent(pointerEvent(w, "pointerdown", { clientX: 272 }));
  assert.equal(layout.dataset.resizing, "", "a drag marks the layout");
  handle.dispatchEvent(pointerEvent(w, "pointermove", { clientX: 332 }));
  assert.equal(resizerWidth(w), "332px");
  assert.equal(handle.getAttribute("aria-valuenow"), "332");
  handle.dispatchEvent(pointerEvent(w, "pointerup", { clientX: 332 }));
  assert.equal(Object.hasOwn(layout.dataset, "resizing"), false);
  assert.deepEqual(capture.captured, [FIXTURE_POINTER_ID]);
  assert.deepEqual(capture.released, [FIXTURE_POINTER_ID]);
  assert.equal(w.localStorage.getItem(widthKey), "332");
  app.dispose();
  f.dom.window.close();
});

await test("sidebar resizer ends a cancelled drag, ignores later moves, and still saves when the capture is already released", async () => {
  const { f, app, handle, layout } = await resizerApp({ releaseThrows: true });
  const { w } = f;
  handle.dispatchEvent(pointerEvent(w, "pointerdown", { clientX: 272 }));
  handle.dispatchEvent(pointerEvent(w, "pointermove", { clientX: 300 }));
  handle.dispatchEvent(pointerEvent(w, "pointercancel", { clientX: 300 }));
  assert.equal(Object.hasOwn(layout.dataset, "resizing"), false);
  handle.dispatchEvent(pointerEvent(w, "pointermove", { clientX: 400 }));
  assert.equal(resizerWidth(w), "300px");
  assert.equal(w.localStorage.getItem(widthKey), "300");
  app.dispose();
  f.dom.window.close();
});

await test("sidebar resizer ignores secondary buttons, non-primary pointers, and pointers that did not start the drag", async () => {
  const { f, app, handle, layout } = await resizerApp();
  const { w } = f;
  handle.dispatchEvent(pointerEvent(w, "pointermove", { clientX: 400 }));
  handle.dispatchEvent(pointerEvent(w, "pointerup", { clientX: 400 }));
  assert.equal(resizerWidth(w), "", "moves without a drag change nothing");
  assert.equal(w.localStorage.getItem(widthKey), null, "a release without a drag saves nothing");
  handle.dispatchEvent(pointerEvent(w, "pointerdown", { button: 2, clientX: 272 }));
  handle.dispatchEvent(pointerEvent(w, "pointerdown", { clientX: 272, isPrimary: false }));
  assert.equal(Object.hasOwn(layout.dataset, "resizing"), false);
  handle.dispatchEvent(pointerEvent(w, "pointerdown", { clientX: 272 }));
  handle.dispatchEvent(pointerEvent(w, "pointermove", { clientX: 400, pointerId: 9 }));
  assert.equal(resizerWidth(w), "", "another pointer does not move the sidebar");
  handle.dispatchEvent(pointerEvent(w, "pointerup", { clientX: 400, pointerId: 9 }));
  assert.equal(layout.dataset.resizing, "", "another pointer does not end it");
  handle.dispatchEvent(pointerEvent(w, "pointerup", { clientX: 300 }));
  assert.equal(Object.hasOwn(layout.dataset, "resizing"), false);
  app.dispose();
  f.dom.window.close();
});

await test("sidebar resizer drag clamps the width at both the minimum and the maximum", async () => {
  const { f, app, handle } = await resizerApp();
  const { w } = f;
  handle.dispatchEvent(pointerEvent(w, "pointerdown", { clientX: 272 }));
  handle.dispatchEvent(pointerEvent(w, "pointermove", { clientX: 2000 }));
  assert.equal(resizerWidth(w), "614px");
  assert.equal(handle.getAttribute("aria-valuenow"), "614");
  handle.dispatchEvent(pointerEvent(w, "pointermove", { clientX: -2000 }));
  assert.equal(resizerWidth(w), "176px");
  handle.dispatchEvent(pointerEvent(w, "pointerup", { clientX: -2000 }));
  app.dispose();
  f.dom.window.close();
});

await test("sidebar resizer keyboard keys step the width, Shift steps further, Home and End reach the limits, and other keys are ignored", async () => {
  const { f, app, handle } = await resizerApp();
  const { w } = f;
  /** @type {readonly (readonly [string, boolean, string])[]} */
  const scenarios = [
    ["ArrowRight", false, "288px"],
    ["ArrowRight", true, "352px"],
    ["ArrowLeft", false, "336px"],
    ["ArrowLeft", true, "272px"],
    ["Home", false, "176px"],
    ["End", false, "614px"],
  ];
  for (const [key, shiftKey, expected] of scenarios) {
    const event = keyEvent(w, key, { shiftKey });
    handle.dispatchEvent(event);
    assert.equal(resizerWidth(w), expected, `${shiftKey ? "Shift+" : ""}${key}`);
    assert.equal(event.defaultPrevented, true, `${key} is handled`);
  }
  assert.equal(w.localStorage.getItem(widthKey), "614");
  const other = keyEvent(w, "a");
  handle.dispatchEvent(other);
  assert.equal(resizerWidth(w), "614px");
  assert.equal(other.defaultPrevented, false);
  app.dispose();
  f.dom.window.close();
});

await test("sidebar resizer double-click resets to the default width and forgets the saved width", async () => {
  const { f, app, handle } = await resizerApp();
  const { w } = f;
  handle.dispatchEvent(keyEvent(w, "Home"));
  assert.equal(w.localStorage.getItem(widthKey), "176");
  handle.dispatchEvent(new w.MouseEvent("dblclick", { bubbles: true }));
  assert.equal(resizerWidth(w), "");
  assert.equal(handle.getAttribute("aria-valuenow"), "272");
  assert.equal(w.localStorage.getItem(widthKey), null);
  app.dispose();
  f.dom.window.close();
});

await test("sidebar resizer re-clamps a dragged width when the window narrows and leaves the default alone", async () => {
  const { f, app, handle } = await resizerApp();
  const { w } = f;
  handle.dispatchEvent(keyEvent(w, "End"));
  Object.defineProperty(w, "innerWidth", { configurable: true, value: 500 });
  w.dispatchEvent(new w.Event("resize"));
  assert.equal(resizerWidth(w), "300px");
  assert.equal(handle.getAttribute("aria-valuemax"), "300");
  app.dispose();
  f.dom.window.close();
  const next = await resizerApp();
  Object.defineProperty(next.w, "innerWidth", { configurable: true, value: 500 });
  next.w.dispatchEvent(new next.w.Event("resize"));
  assert.equal(resizerWidth(next.w), "");
  assert.equal(next.handle.getAttribute("aria-valuemax"), "300");
  next.app.dispose();
  next.f.dom.window.close();
});

await test("sidebar resizer is hidden and out of the tab order while collapsed, and keeps its width on expand", async () => {
  const { f, app, handle } = await resizerApp();
  const { w } = f;
  const toggle = requiredHtml(w.document.querySelector("#sidebar-toggle"));
  handle.dispatchEvent(keyEvent(w, "Home"));
  toggle.click();
  await settle();
  assert.equal(handle.hidden, true);
  assert.equal(handle.getAttribute("tabindex"), "-1");
  toggle.click();
  await settle();
  assert.equal(handle.hidden, false);
  assert.equal(handle.getAttribute("tabindex"), "0");
  assert.equal(resizerWidth(w), "176px");
  app.dispose();
  f.dom.window.close();
});

await test("sidebar resizer stops reacting to keys, pointers, double-clicks, and window resizes after dispose", async () => {
  const { f, app, handle } = await resizerApp();
  const { w } = f;
  app.dispose();
  handle.dispatchEvent(keyEvent(w, "Home"));
  handle.dispatchEvent(pointerEvent(w, "pointerdown", { clientX: 272 }));
  handle.dispatchEvent(pointerEvent(w, "pointermove", { clientX: 400 }));
  handle.dispatchEvent(new w.MouseEvent("dblclick", { bubbles: true }));
  Object.defineProperty(w, "innerWidth", { configurable: true, value: 500 });
  w.dispatchEvent(new w.Event("resize"));
  assert.equal(resizerWidth(w), "");
  assert.equal(handle.getAttribute("aria-valuemax"), "614");
  assert.equal(w.localStorage.getItem(widthKey), null);
  f.dom.window.close();
});

/**
 * @param {string} path
 * @returns {{path: string, kind: string, html: string, url: string}}
 */
const historyPage = (path) => ({
  html: `<p>Body of ${path}</p>`,
  kind: "markdown",
  path,
  url: `api/raw?path=${path}`,
});
function historyFixture(initial = "a.md") {
  const files = Object.fromEntries(["a.md", "b.md", "c.md", "d.md"].map((path) => [path, historyPage(path)]));
  const f = fixture(files);
  f.w.history.replaceState(null, "", `?file=${initial}`);
  return f;
}
/**
 * @param {FrontendFixture} f
 * @returns {string}
 */
function openedFile(f) {
  return requiredElement(f.w.document.querySelector(".file-title")).textContent;
}
/**
 * @param {FrontendFixture} f
 * @param {string} key
 * @param {KeyboardEventInit} init
 * @returns {Promise<KeyboardEvent>}
 */
async function pressHistoryKey(f, key, init = {}) {
  const event = keyboard(f.w, { ctrlKey: true, key, ...init });
  f.w.document.dispatchEvent(event);
  await settle();
  return event;
}
function deferredFile() {
  /** @type {PromiseWithResolvers<Response>} */
  const pending = Promise.withResolvers();
  return { release: pending.resolve, response: pending.promise };
}

// @scenario specs/behaviours/file-history.feature: Ctrl+O goes back to the file opened before the current one
// @scenario specs/behaviours/file-history.feature: Ctrl+I goes forward again after going back
// @scenario specs/behaviours/file-history.feature: Opening a different file adds it to the history
await test("Ctrl+O and Ctrl+I step through opened files in the order A to B to C", async () => {
  const f = historyFixture("a.md");
  const app = await boot(f.w);
  await app.navigate("b.md");
  await app.navigate("c.md");
  assert.equal(openedFile(f), "c.md");
  const back = await pressHistoryKey(f, "o");
  assert.equal(openedFile(f), "b.md");
  assert.equal(f.w.location.search, "?file=b.md");
  assert.equal(back.defaultPrevented, true, "the browser's Ctrl+O must not fire");
  await pressHistoryKey(f, "o");
  assert.equal(openedFile(f), "a.md");
  await pressHistoryKey(f, "i");
  assert.equal(openedFile(f), "b.md");
  await pressHistoryKey(f, "i");
  assert.equal(openedFile(f), "c.md");
  assert.equal(f.w.location.search, "?file=c.md");
  app.dispose();
  f.dom.window.close();
});

// @scenario specs/behaviours/file-history.feature: Opening a file after going back drops the forward files
await test("going back and then opening a new file drops the forward entries", async () => {
  const f = historyFixture("a.md");
  const app = await boot(f.w);
  await app.navigate("b.md");
  await app.navigate("c.md");
  await pressHistoryKey(f, "o");
  await pressHistoryKey(f, "o");
  assert.equal(openedFile(f), "a.md");
  await app.navigate("d.md");
  await pressHistoryKey(f, "i");
  assert.equal(openedFile(f), "d.md", "B and C are gone");
  await pressHistoryKey(f, "o");
  assert.equal(openedFile(f), "a.md");
  await pressHistoryKey(f, "i");
  assert.equal(openedFile(f), "d.md");
  app.dispose();
  f.dom.window.close();
});

// @scenario specs/behaviours/file-history.feature: Ctrl+O and Ctrl+I do nothing at either end of the history
await test("Ctrl+O and Ctrl+I at the ends of the history stay put and are still consumed", async () => {
  const f = historyFixture("a.md");
  const app = await boot(f.w);
  const back = await pressHistoryKey(f, "o");
  assert.equal(openedFile(f), "a.md");
  assert.equal(back.defaultPrevented, true);
  const requests = f.requests.length;
  await pressHistoryKey(f, "o");
  assert.equal(openedFile(f), "a.md");
  assert.equal(f.requests.length, requests, "no file is requested at the start");
  await app.navigate("c.md");
  await pressHistoryKey(f, "i");
  await pressHistoryKey(f, "i");
  assert.equal(openedFile(f), "c.md");
  app.dispose();
  f.dom.window.close();
});

// @scenario specs/behaviours/file-history.feature: Reopening the current file adds nothing to the history
await test("re-opening the current file adds no entry", async () => {
  const f = historyFixture("a.md");
  const app = await boot(f.w);
  await app.navigate("a.md");
  await app.navigate("b.md");
  await pressHistoryKey(f, "o");
  assert.equal(openedFile(f), "a.md");
  await pressHistoryKey(f, "o");
  assert.equal(openedFile(f), "a.md");
  await pressHistoryKey(f, "i");
  assert.equal(openedFile(f), "b.md");
  app.dispose();
  f.dom.window.close();
});

// @scenario specs/behaviours/file-history.feature: A file that no longer opens is skipped and removed from the history
await test("a file that can no longer be opened is dropped and the next entry in the same direction is used", async () => {
  const f = historyFixture("a.md");
  const app = await boot(f.w);
  await app.navigate("b.md");
  await app.navigate("c.md");
  f.files["b.md"] = new Error("file vanished");
  await pressHistoryKey(f, "o");
  assert.equal(openedFile(f), "a.md", "the missing B is skipped");
  assert.ok(f.requests.includes("api/file?path=b.md"));
  await pressHistoryKey(f, "i");
  assert.equal(openedFile(f), "c.md", "B was dropped from forward history");
  app.dispose();
  f.dom.window.close();
});

await test("a missing forward entry is skipped going forward, and the position stays when nothing opens", async () => {
  const f = historyFixture("a.md");
  const app = await boot(f.w);
  await app.navigate("b.md");
  await app.navigate("c.md");
  await pressHistoryKey(f, "o");
  await pressHistoryKey(f, "o");
  assert.equal(openedFile(f), "a.md");
  f.files["b.md"] = new Error("file vanished");
  await pressHistoryKey(f, "i");
  assert.equal(openedFile(f), "c.md", "the missing B is skipped going forward");
  await pressHistoryKey(f, "o");
  assert.equal(openedFile(f), "a.md");
  await pressHistoryKey(f, "o");
  assert.equal(openedFile(f), "a.md", "nothing older remains");
  app.dispose();
  f.dom.window.close();
});

await test("when every earlier entry is missing, Ctrl+O stays on the current file", async () => {
  const f = historyFixture("a.md");
  const app = await boot(f.w);
  await app.navigate("b.md");
  f.files["a.md"] = new Error("file vanished");
  const probesBefore = f.requests.filter((r) => r === "api/file?path=a.md");
  await pressHistoryKey(f, "o");
  assert.equal(openedFile(f), "b.md");
  assert.equal(f.w.location.search, "?file=b.md");
  assert.equal(
    f.requests.filter((r) => r === "api/file?path=a.md").length,
    probesBefore.length + 1,
    "the missing entry is probed once"
  );
  await pressHistoryKey(f, "i");
  assert.equal(openedFile(f), "b.md");
  app.dispose();
  f.dom.window.close();
});

// @scenario specs/behaviours/file-history.feature: Ctrl+O and Ctrl+I do nothing in the finder, a text field or with another modifier
await test("Ctrl+O and Ctrl+I are ignored while the finder dialog is open", async () => {
  const f = historyFixture("a.md");
  const app = await boot(f.w);
  await app.navigate("b.md");
  f.w.document.dispatchEvent(
    new f.w.KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      key: "k",
    })
  );
  assert.equal(requiredDialog(f.w.document.querySelector("#file-finder")).open, true);
  const event = await pressHistoryKey(f, "o");
  assert.equal(openedFile(f), "b.md");
  assert.equal(event.defaultPrevented, false);
  requiredHtml(f.w.document.querySelector("#file-finder-close")).click();
  await pressHistoryKey(f, "o");
  assert.equal(openedFile(f), "a.md");
  app.dispose();
  f.dom.window.close();
});

// @scenario specs/behaviours/file-history.feature: Ctrl+O and Ctrl+I do nothing in the finder, a text field or with another modifier
await test("Ctrl+O and Ctrl+I are ignored in editable text and act on non-editable content", async () => {
  const f = historyFixture("a.md");
  const app = await boot(f.w);
  await app.navigate("b.md");
  const textarea = f.w.document.createElement("textarea");
  const editable = f.w.document.createElement("div");
  editable.setAttribute("contenteditable", "true");
  const locked = f.w.document.createElement("div");
  locked.setAttribute("contenteditable", "false");
  f.w.document.body.append(textarea, editable, locked);
  await runCases(
    [requiredElement(f.w.document.querySelector("#file-finder-query")), textarea, editable],
    async (target) => {
      const event = keyboard(f.w, { ctrlKey: true, key: "o" });
      target.dispatchEvent(event);
      await settle();
      assert.equal(openedFile(f), "b.md");
      assert.equal(event.defaultPrevented, false);
    }
  );
  const lockedEvent = keyboard(f.w, { ctrlKey: true, key: "o" });
  locked.dispatchEvent(lockedEvent);
  await settle();
  assert.equal(openedFile(f), "a.md", "non-editable content acts");
  assert.equal(lockedEvent.defaultPrevented, true);
  app.dispose();
  f.dom.window.close();
});

// @scenario specs/behaviours/file-history.feature: Ctrl+O and Ctrl+I do nothing in the finder, a text field or with another modifier
// @scenario specs/behaviours/file-history.feature: On macOS Ctrl+O still goes back through the history
await test("Meta, Alt, Shift and Ctrl+Shift combinations are ignored, and Ctrl+O works the same on macOS and elsewhere", async () => {
  await runCases(["MacIntel", "Win32"], async (platform) => {
    const f = historyFixture("a.md");
    setPlatform(f.w, platform);
    const app = await boot(f.w);
    await app.navigate("b.md");
    await runCases(
      [
        { key: "o", metaKey: true },
        { altKey: true, ctrlKey: true, key: "o" },
        { ctrlKey: true, key: "o", shiftKey: true },
        { ctrlKey: true, key: "o", metaKey: true },
        { key: "o" },
        { ctrlKey: true, key: "x" },
      ],
      async (init) => {
        const event = keyboard(f.w, init);
        f.w.document.dispatchEvent(event);
        await settle();
        assert.equal(openedFile(f), "b.md", `${platform} ${JSON.stringify(init)}`);
        assert.equal(event.defaultPrevented, false, JSON.stringify(init));
      }
    );
    await pressHistoryKey(f, "O");
    assert.equal(openedFile(f), "a.md", `${platform} Caps Lock Ctrl+O acts`);
    app.dispose();
    f.dom.window.close();
  });
});

// @scenario specs/behaviours/file-history.feature: Browser Back moves the position without adding a history entry
await test("popstate to the previous or next entry moves the position without recording a visit", async () => {
  const f = historyFixture("a.md");
  const app = await boot(f.w);
  await app.navigate("b.md");
  await app.navigate("c.md");
  await pressHistoryKey(f, "o");
  await pressHistoryKey(f, "o");
  assert.equal(openedFile(f), "a.md");
  f.w.history.replaceState(null, "", "?file=b.md");
  f.w.dispatchEvent(new f.w.PopStateEvent("popstate"));
  await settle();
  assert.equal(openedFile(f), "b.md");
  await pressHistoryKey(f, "i");
  assert.equal(openedFile(f), "c.md", "the forward entry survived popstate");
  f.w.history.replaceState(null, "", "?file=b.md");
  f.w.dispatchEvent(new f.w.PopStateEvent("popstate"));
  await settle();
  assert.equal(openedFile(f), "b.md");
  await pressHistoryKey(f, "o");
  assert.equal(openedFile(f), "a.md");
  await pressHistoryKey(f, "i");
  await pressHistoryKey(f, "i");
  assert.equal(openedFile(f), "c.md");
  app.dispose();
  f.dom.window.close();
});

await test("popstate to an unrelated file records a normal visit and drops the forward entries", async () => {
  const f = historyFixture("a.md");
  const app = await boot(f.w);
  await app.navigate("b.md");
  await app.navigate("c.md");
  await pressHistoryKey(f, "o");
  f.w.history.replaceState(null, "", "?file=d.md");
  f.w.dispatchEvent(new f.w.PopStateEvent("popstate"));
  await settle();
  assert.equal(openedFile(f), "d.md");
  await pressHistoryKey(f, "i");
  assert.equal(openedFile(f), "d.md");
  await pressHistoryKey(f, "o");
  assert.equal(openedFile(f), "b.md");
  await pressHistoryKey(f, "o");
  assert.equal(openedFile(f), "a.md");
  app.dispose();
  f.dom.window.close();
});

await test("anchor-only navigation in the same file records nothing", async () => {
  const f = historyFixture("a.md");
  const app = await boot(f.w);
  await app.navigate("b.md");
  await app.navigate("b.md", "section");
  await pressHistoryKey(f, "o");
  assert.equal(openedFile(f), "a.md", "the anchor did not add a B entry");
  f.w.history.replaceState(null, "", "?file=a.md#other");
  f.w.dispatchEvent(new f.w.PopStateEvent("popstate"));
  await settle();
  await pressHistoryKey(f, "i");
  assert.equal(openedFile(f), "b.md");
  app.dispose();
  f.dom.window.close();
});

await test("dispose removes the history shortcut", async () => {
  const f = historyFixture("a.md");
  const app = await boot(f.w);
  await app.navigate("b.md");
  app.dispose();
  const requests = f.requests.length;
  const event = keyboard(f.w, { ctrlKey: true, key: "o" });
  f.w.document.dispatchEvent(event);
  await settle();
  assert.equal(f.w.location.search, "?file=b.md");
  assert.equal(f.requests.length, requests);
  assert.equal(event.defaultPrevented, false);
  f.dom.window.close();
});

await test("a history step cannot move the viewer once the controller is disposed", async () => {
  await runCases([true, false], async (succeeds) => {
    const f = historyFixture("a.md");
    const app = await boot(f.w);
    await app.navigate("b.md");
    const pending = deferredFile();
    f.files["a.md"] = () => pending.response;
    await pressHistoryKey(f, "o");
    app.dispose();
    pending.release(succeeds ? jsonResponse(historyPage("a.md")) : new Response("gone", { status: 404 }));
    await settle();
    assert.equal(f.w.location.search, "?file=b.md");
    f.dom.window.close();
  });
});

await test("a history step re-reads the history when it resolves, after another visit", async () => {
  const f = historyFixture("a.md");
  const app = await boot(f.w);
  await app.navigate("b.md");
  await app.navigate("c.md");
  const pending = deferredFile();
  f.files["b.md"] = () => pending.response;
  await pressHistoryKey(f, "o");
  await app.navigate("d.md");
  pending.release(jsonResponse(historyPage("b.md")));
  await settle();
  assert.equal(openedFile(f), "c.md");
  app.dispose();
  f.dom.window.close();
});

await test("viewer rejects a finder control that is not a dialog", async () => {
  const f = fixture();
  try {
    const dialog = requiredDialog(f.w.document.querySelector("#file-finder"));
    assert.ok(dialog);
    const substitute = f.w.document.createElement("div");
    substitute.id = "file-finder";
    dialog.replaceWith(substitute);
    await assert.rejects(boot(f.w), /Viewer finder must be a dialog/u);
  } finally {
    f.dom.window.close();
  }
});

await test("viewer reports non-Error file failures", async () => {
  const failures = [
    { expected: "offline", value: "offline" },
    { expected: "remote unavailable", value: { message: "remote unavailable" } },
    { expected: "Unexpected error", value: null },
  ];
  await Promise.all(
    failures.map(async (failure) => {
      const pending = Promise.withResolvers();
      /** @type {PromiseWithResolvers<void>} */
      const started = Promise.withResolvers();
      const f = fixture({
        "doc.md": () => {
          started.resolve();
          return pending.promise;
        },
      });
      try {
        const loading = boot(f.w);
        await started.promise;
        pending.reject(failure.value);
        const app = await loading;
        const panel = f.w.document.querySelector("#panel");
        assert.ok(panel);
        assert.equal(panel.textContent, failure.expected);
        app.dispose();
      } finally {
        f.dom.window.close();
      }
    })
  );
});

await test("copy controls with missing code or status are ignored safely", async () => {
  const f = fixture();
  /** @type {unknown[]} */
  const errors = [];
  f.w.addEventListener("error", (event) => {
    event.preventDefault();
    errors.push(event.error);
  });
  try {
    const app = await boot(f.w);
    const panel = f.w.document.querySelector("#panel");
    assert.ok(panel);
    const button = f.w.document.createElement("button");
    button.dataset.copyCode = "";
    panel.append(button);
    button.click();
    await settle();
    assert.deepEqual(errors, []);
    app.dispose();
  } finally {
    f.dom.window.close();
  }
});

await test("malformed tree entries show an error while keeping the selected preview usable", async () => {
  const f = fixture({ "doc.md": markdown("<h1>Visible preview</h1>") });
  const originalFetch = f.w.fetch;
  f.w.fetch = async (route, options) => {
    const url = new URL(stringRoute(route), f.w.location.href);
    if (url.pathname.endsWith("/tree")) {
      return jsonResponse({ entries: [{ kind: "file", name: "broken", path: 7 }] });
    }
    return originalFetch(route, options);
  };
  const app = await boot(f.w);
  try {
    assert.match(requiredElement(f.w.document.querySelector("#tree .error")).textContent, /Invalid tree entry/u);
    assert.equal(requiredElement(f.w.document.querySelector("h1")).textContent, "Visible preview");
  } finally {
    app.dispose();
    f.dom.window.close();
  }
});

/**
 * @param {TreeEntry[]} entries
 * @returns {Promise<void>} When the fixture has been checked and closed.
 */
async function checkTreeEntries(entries) {
  const f = fixture({ "doc.md": markdown("<h1>Visible preview</h1>") }, entries);
  const app = await boot(f.w);
  try {
    assert.deepEqual(
      [...f.w.document.querySelectorAll("#tree button.entry")].map((button) => button.textContent),
      entries.map((entry) => entry.name)
    );
    assert.equal(f.w.document.querySelector("#tree .error"), null);
  } finally {
    app.dispose();
    f.dom.window.close();
  }
}

await test("empty and valid tree responses render their entries", async () => {
  await checkTreeEntries([]);
  await checkTreeEntries([{ kind: "file", name: "notes.md", path: "notes.md" }]);
});

await test("malformed info uses the existing startup error surface", async () => {
  const badInfo = fixture({ "doc.md": markdown("visible") });
  const originalFetch = badInfo.w.fetch;
  badInfo.w.fetch = async (route, options) => {
    const url = new URL(stringRoute(route), badInfo.w.location.href);
    if (url.pathname.endsWith("/info")) {
      return jsonResponse({ root: 42 });
    }
    return originalFetch(route, options);
  };
  const first = await boot(badInfo.w);
  try {
    assert.equal(requiredElement(badInfo.w.document.querySelector("#status")).textContent, "Unavailable");
    assert.match(
      requiredElement(badInfo.w.document.querySelector("#panel .error")).textContent,
      /Invalid info response/u
    );
  } finally {
    first.dispose();
    badInfo.dom.window.close();
  }
});

await test("malformed file response uses the existing preview error surface", async () => {
  const badFile = fixture({ "doc.md": { html: 42, kind: "markdown", path: "doc.md", url: "api/raw?path=doc.md" } });
  const second = await boot(badFile.w);
  try {
    assert.match(
      requiredElement(badFile.w.document.querySelector("#panel .error")).textContent,
      /Invalid file response/u
    );
  } finally {
    second.dispose();
    badFile.dom.window.close();
  }
});

await test("a malformed watcher error uses the reconnecting fallback message", async () => {
  const f = fixture({ "doc.md": markdown("visible") });
  const app = await boot(f.w);
  try {
    const [stream] = f.streams;
    assert.ok(stream);
    await stream.emit("watch-error", JSON.stringify({ message: 42 }));
    assert.equal(
      requiredElement(f.w.document.querySelector("#status")).textContent,
      "Live update watcher failed; reconnecting"
    );
  } finally {
    app.dispose();
    f.dom.window.close();
  }
});
