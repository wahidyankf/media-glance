// Shared jsdom boundary for the behaviour bindings of the file finder, file history and media viewer.
import { JSDOM } from "jsdom";
import { boot } from "../../web/app.js";

const markup =
  '<header><button id="sidebar-toggle" type="button" aria-controls="sidebar" aria-expanded="true">Hide sidebar</button><b id="workspace"></b><span id="status"></span><button id="search-files" type="button">Search files</button><button id="theme-toggle" type="button">Light mode</button></header><dialog id="file-finder" aria-labelledby="file-finder-title"><h2 id="file-finder-title">Search files</h2><label for="file-finder-query">File name or path</label><input id="file-finder-query" type="search" aria-controls="file-finder-results" /><p id="file-finder-status" role="status"></p><div id="file-finder-results" role="listbox" aria-label="Files"></div><button id="file-finder-close" type="button">Close</button></dialog><div class="layout"><nav id="sidebar"><div id="tree"></div></nav><div id="sidebar-resizer" role="separator" aria-orientation="vertical" aria-controls="sidebar" aria-label="Resize sidebar" aria-valuemin="176" aria-valuemax="640" aria-valuenow="272" tabindex="0"></div><main id="panel"></main></div>';

export { boot };

export async function settle() {
  // The viewer runs its events on promise chains, not timers, so yielding a fixed number of turns drains them.
  for (let turn = 0; turn < 100; turn += 1) await null;
}

export function behaviourViewer(files = {}, options = {}) {
  const dom = new JSDOM(markup, {
    url: options.url ?? "http://127.0.0.1:57300/v/token/?file=doc.md",
  });
  const w = dom.window;
  const requests = [];
  const streams = [];
  const timers = [];
  const delays = [];
  let disconnects = 0;
  w.HTMLElement.prototype.scrollIntoView = function scrollIntoView() {
    this.revealed = true;
  };
  w.HTMLDialogElement.prototype.showModal = function showModal() {
    this.open = true;
    this.querySelector("input")?.focus();
  };
  w.HTMLDialogElement.prototype.close = function close() {
    this.open = false;
  };
  const CSS = { escape: (value) => value };
  w.matchMedia = () => ({ matches: false });
  const ResizeObserver = class {
    constructor(callback) {
      this.callback = callback;
      /** @type {Set<Element>} */
      this.targets = new Set();
    }
    /** @param {Element} target */
    observe(target) {
      this.targets.add(target);
      this.callback();
    }
    disconnect() {
      this.targets.clear();
      disconnects += 1;
    }
    /** @param {Element} target */
    unobserve(target) {
      this.targets.delete(target);
    }
  };
  w.fetch = async (route) => {
    requests.push(route);
    const url = new URL(route, w.location.href);
    if (url.pathname.endsWith("/search")) return options.search ? options.search(url) : searchResponse([]);
    const path = url.searchParams.get("path");
    const result = url.pathname.endsWith("/info")
      ? { root: "/synthetic/workspace" }
      : url.pathname.endsWith("/tree")
        ? { entries: options.tree ?? [] }
        : files[path];
    if (result instanceof Error) return { ok: false, text: async () => result.message };
    if (typeof result === "function") return result();
    return { ok: true, json: async () => result };
  };
  const EventSource = class {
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
  };
  w.setTimeout = (callback, ms) => {
    timers.push(callback);
    delays.push(ms);
    return timers.length;
  };
  w.clearTimeout = () => {};
  return {
    w: Object.assign(w, { CSS, EventSource, ResizeObserver }),
    dom,
    files,
    requests,
    streams,
    timers,
    delays,
    async advanceTimers() {
      for (const callback of timers.splice(0)) {
        callback();
        await settle();
      }
    },
    close() {
      dom.window.close();
    },
    get disconnects() {
      return disconnects;
    },
  };
}

export function searchResponse(entries, incomplete = false) {
  return { ok: true, json: async () => ({ entries, incomplete }) };
}

export function fileEntries(paths) {
  return paths.map((path) => ({ name: path.split("/").pop(), path }));
}

export function keyboard(w, init) {
  return new w.KeyboardEvent("keydown", {
    key: "b",
    bubbles: true,
    cancelable: true,
    ...init,
  });
}

export async function pressKey(f, init, target = f.w.document) {
  const event = keyboard(f.w, init);
  target.dispatchEvent(event);
  await settle();
  return event;
}

export function setPlatform(w, platform) {
  Object.defineProperty(w.navigator, "platform", { value: platform });
}

export function setViewport(w, width, height) {
  w.innerHeight = height;
  Object.defineProperty(w.HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get: () => width,
  });
  Object.defineProperty(w.HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get: () => height,
  });
}

export function openedFile(f) {
  return f.w.document.querySelector(".file-title").textContent;
}

export function markdownFile(path, html = `<p>Body of ${path}</p>`) {
  return { path, kind: "markdown", html, url: `api/raw?path=${path}` };
}

export function standaloneFile(path, kind) {
  return { path, kind, name: path, url: `api/raw?path=${path}` };
}

export function deferred() {
  let release;
  const response = new Promise((resolve) => {
    release = resolve;
  });
  return { response, release };
}

export function mediaFixture({ alt = "Example", width = 400, height = 300 } = {}) {
  const f = behaviourViewer({});
  const image = f.w.document.createElement("img");
  image.src = `api/raw?path=${alt}&revision=2`;
  image.alt = alt;
  Object.defineProperties(image, {
    naturalWidth: { value: width },
    naturalHeight: { value: height },
    complete: { value: true },
  });
  f.w.document.querySelector("#panel").append(image);
  setViewport(f.w, 1000, 1000);
  f.image = image;
  return f;
}
