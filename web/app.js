import { createFileHistory } from "./file-history.js";
import { createFileFinder } from "./finder.js";
import { mediaViewers } from "./media.js";
import { clampWidth, nextWidth, parseSavedWidth, SIDEBAR_WIDTH_KEY, widthLimits } from "./sidebar-width.js";

/** @import { Mermaid, RenderResult } from "mermaid" */

const FALLBACK_ROOT_FONT_PX = 16;
const INITIAL_RECONNECT_DELAY_MS = 1000;
const RECONNECT_BACKOFF_MULTIPLIER = 2;
const MAX_RECONNECT_DELAY_MS = 5000;

/**
 * @typedef {Readonly<Pick<Mermaid, "initialize"> & {
 *   render: (id: string, text: string) => Promise<Pick<RenderResult, "svg">>
 * }>} MermaidPort
 */

/**
 * @param {unknown} error
 * @returns {string}
 */
function errorMessage(error) {
  if (typeof error === "string") {
    return error;
  }
  if (typeof error === "object" && error !== null && "message" in error && typeof error.message === "string") {
    return error.message;
  }
  return "Unexpected error";
}

/**
 * @typedef {Pick<Window, "document" | "location" | "history" | "fetch" | "setTimeout" | "clearTimeout" |
 *   "localStorage" | "navigator" | "getComputedStyle" | "innerWidth" | "innerHeight"> & {
 *   AbortController: typeof AbortController,
 *   Element: typeof Element,
 *   HTMLElement: typeof HTMLElement,
 *   SVGElement: typeof SVGElement,
 *   HTMLImageElement: typeof HTMLImageElement,
 *   HTMLDialogElement: typeof HTMLDialogElement,
 *   HTMLAnchorElement: typeof HTMLAnchorElement,
 *   HTMLButtonElement: typeof HTMLButtonElement,
 *   window: Pick<Window, "addEventListener">,
 *   matchMedia: (query: string) => {matches: boolean},
 *   CSS: Pick<typeof CSS, "escape">,
 *   EventSource: new (url: string) => {addEventListener: (type: string, listener: (event: MessageEvent) => void) => void, close: () => void},
 *   loadMermaid?: () => Promise<{default: MermaidPort}>
 * } & ({mediaViewers: typeof mediaViewers, ResizeObserver?: typeof ResizeObserver} |
 *      {mediaViewers?: undefined, ResizeObserver: typeof ResizeObserver})} AppHost
 * @param {AppHost} host
 * @returns {Promise<{dispose: () => void, navigate: (path: string, anchor?: string, push?: boolean, record?: boolean) => Promise<void>, refresh: () => Promise<void>, subscribe: (force?: boolean) => void}>} The viewer controller.
 */
export async function boot(host) {
  const { document, location, history, fetch, EventSource, window, CSS, matchMedia, setTimeout, clearTimeout } = host;
  /**
   * @param {import("./media.js").MediaState} state
   * @returns {ReturnType<typeof mediaViewers>} The active media viewer controls.
   */
  const makeViewers = (state) => (host.mediaViewers ? host.mediaViewers(state) : mediaViewers(state, host));
  const loadMermaid = host.loadMermaid ?? (() => import("./vendor/mermaid.esm.min.mjs"));
  const lifetime = new host.AbortController();
  const fontsReady = Promise.all([
    document.fonts?.load('16px "Source Sans 3"'),
    document.fonts?.load('600 16px "Source Sans 3"'),
    document.fonts?.load('16px "STIX Two Math"'),
  ]);

  /**
   * @param {string} selector
   * @returns {HTMLElement}
   */
  function requiredElement(selector) {
    const element = document.querySelector(selector);
    if (!(element instanceof host.HTMLElement)) {
      throw new TypeError(`Missing required viewer element: ${selector}`);
    }
    return element;
  }
  const tree = requiredElement("#tree");
  const panel = requiredElement("#panel");
  const status = requiredElement("#status");
  const themeToggle = requiredElement("#theme-toggle");
  let theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  try {
    const saved = host.localStorage.getItem("media-glance.theme");
    if (saved === "dark" || saved === "light") {
      theme = saved;
    }
  } catch {
    // Storage can be denied; the system preference still works.
  }
  themeToggle.dataset.themeControl = "";
  function applyTheme() {
    document.documentElement.dataset.theme = theme;
    for (const control of document.querySelectorAll("[data-theme-control]")) {
      control.textContent = theme === "dark" ? "Light mode" : "Dark mode";
    }
  }
  applyTheme();
  const sidebarToggle = requiredElement("#sidebar-toggle");
  const layout = requiredElement(".layout");
  const sidebarResizer = requiredElement("#sidebar-resizer");
  /** @returns {HTMLDialogElement} */
  function requiredFinderDialog() {
    const element = requiredElement("#file-finder");
    if (!(element instanceof host.HTMLDialogElement)) {
      throw new TypeError("Viewer finder must be a dialog");
    }
    return element;
  }
  const finderDialog = requiredFinderDialog();
  const apple = /Mac|iPhone|iPad|iPod/u.test(host.navigator.platform);
  const editableTarget = 'input, textarea, [contenteditable]:not([contenteditable="false"])';
  let sidebar = "shown";
  try {
    const saved = host.localStorage.getItem("media-glance.sidebar");
    if (saved === "hidden" || saved === "shown") {
      sidebar = saved;
    }
  } catch {
    // Storage can be denied; the explorer stays visible for this tab.
  }
  function applySidebar() {
    const shown = sidebar === "shown";
    layout.dataset.sidebar = shown ? "shown" : "collapsed";
    sidebarToggle.setAttribute("aria-expanded", String(shown));
    sidebarToggle.textContent = shown ? "Hide sidebar" : "Show sidebar";
    sidebarResizer.hidden = !shown;
    sidebarResizer.tabIndex = shown ? 0 : -1;
  }
  function sidebarLimits() {
    const rootPx = parseFloat(host.getComputedStyle(document.documentElement).fontSize);
    return widthLimits(host.innerWidth, rootPx || FALLBACK_ROOT_FONT_PX);
  }
  // A null value keeps the stylesheet default; a number is a dragged or saved width in px.
  /** @type {number | null} */
  let sidebarWidth = null;
  try {
    sidebarWidth = parseSavedWidth(host.localStorage.getItem(SIDEBAR_WIDTH_KEY), sidebarLimits());
  } catch {
    // Storage can be denied; the stylesheet default still works for this tab.
  }
  function currentSidebarWidth(limits = sidebarLimits()) {
    if (sidebarWidth !== null) {
      return sidebarWidth;
    }
    return host.matchMedia("(max-width: 700px)").matches ? limits.min : limits.fallback;
  }
  function applySidebarWidth() {
    const limits = sidebarLimits();
    if (sidebarWidth === null) {
      layout.style.removeProperty("--sidebar-width");
    } else {
      layout.style.setProperty("--sidebar-width", `${sidebarWidth}px`);
    }
    sidebarResizer.setAttribute("aria-valuemin", String(limits.min));
    sidebarResizer.setAttribute("aria-valuemax", String(limits.max));
    sidebarResizer.setAttribute("aria-valuenow", String(currentSidebarWidth(limits)));
  }
  function saveSidebarWidth() {
    try {
      if (sidebarWidth === null) {
        host.localStorage.removeItem(SIDEBAR_WIDTH_KEY);
      } else {
        host.localStorage.setItem(SIDEBAR_WIDTH_KEY, String(sidebarWidth));
      }
    } catch {
      // Keep the width for this tab when persistence is denied.
    }
  }
  applySidebar();
  applySidebarWidth();
  const expanded = new Set([""]);
  let selected = new URL(location.href).searchParams.get("file") ?? "";
  // Per-tab, in memory only: Ctrl+O and Ctrl+I walk the files opened here.
  const fileHistory = createFileHistory(selected);
  /** @type {InstanceType<AppHost["EventSource"]> | null | undefined} */
  let source;
  let subscription = "";
  let generation = 0;
  /** @type {MermaidPort | undefined} */
  let mermaid;
  let refreshing = false;
  let refreshAgain = false;
  let watchFailure = "";
  /** @type {number | undefined} */
  let reconnectTimer;
  let reconnectDelay = INITIAL_RECONNECT_DELAY_MS;
  /** @type {ReturnType<typeof mediaViewers> | undefined} */
  let viewers;
  let mediaState = { expanded: null, items: new Map() };
  let renderedFile = "";
  let treeRevision = 0;
  let disposed = false;

  /**
   * @param {string} route
   * @returns {Promise<unknown>} The decoded API response.
   */
  async function api(route) {
    const response = await fetch(`api/${route}`, {
      cache: "no-store",
      signal: lifetime.signal,
    });
    if (!response.ok) {
      throw new Error(await response.text());
    }
    return response.json();
  }

  /**
   * @param {string} text
   * @param {boolean} [error]
   * @returns {HTMLParagraphElement} The message element.
   */
  function message(text, error = false) {
    const paragraph = document.createElement("p");
    paragraph.textContent = text;
    if (error) {
      paragraph.className = "error";
    }
    return paragraph;
  }

  /** @param {HTMLElement} pre */
  function addCopyAction(pre) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.copyCode = "";
    button.className = "code-copy";
    button.textContent = "Copy";
    button.setAttribute("aria-label", "Copy code");
    const feedback = document.createElement("span");
    feedback.className = "code-copy-status";
    feedback.setAttribute("role", "status");
    pre.classList.add("code-block");
    pre.append(button, feedback);
  }

  /** @param {HTMLElement} container */
  function addCopyActions(container) {
    for (const code of container.querySelectorAll("pre > code")) {
      if (code.parentElement) {
        addCopyAction(code.parentElement);
      }
    }
  }

  /**
   * @param {string} path
   * @param {HTMLElement} container
   * @returns {Promise<void>} When the directory is rendered.
   */
  async function directory(path, container) {
    if (disposed) {
      return;
    }
    /** @type {unknown} */
    const result = await api(`tree?path=${encodeURIComponent(path)}`);
    if (disposed) {
      return;
    }
    if (typeof result !== "object" || result === null || !("entries" in result) || !Array.isArray(result.entries)) {
      throw new TypeError("Invalid tree response");
    }
    const fragment = document.createDocumentFragment();
    for (const item of result.entries) {
      /** @type {unknown} */
      const entry = item;
      if (
        typeof entry !== "object" ||
        entry === null ||
        !("name" in entry) ||
        typeof entry.name !== "string" ||
        !("path" in entry) ||
        typeof entry.path !== "string" ||
        !("kind" in entry) ||
        typeof entry.kind !== "string"
      ) {
        throw new TypeError("Invalid tree entry");
      }
      const { name, path: entryPath, kind } = entry;
      const button = document.createElement("button");
      button.className = "entry";
      button.textContent = name;
      const wrapper = document.createElement("div");
      wrapper.append(button);
      if (kind === "directory") {
        button.classList.add("folder");
        button.setAttribute("aria-expanded", String(expanded.has(entryPath)));
        if (expanded.has(entryPath)) {
          const children = document.createElement("div");
          children.className = "children";
          try {
            await directory(entryPath, children);
          } catch (error) {
            children.append(message(errorMessage(error), true));
          }
          wrapper.append(children);
        }
        button.addEventListener(
          "click",
          async () => {
            if (expanded.has(entryPath)) {
              for (const value of expanded) {
                if (value === entryPath || value.startsWith(`${entryPath}/`)) {
                  expanded.delete(value);
                }
              }
            } else {
              expanded.add(entryPath);
            }
            await refreshTree();
            if (disposed) {
              return;
            }
            subscribe();
            tree.querySelectorAll(".folder").forEach((folder) => {
              if (folder instanceof host.HTMLElement && folder.textContent === name) {
                folder.focus();
              }
            });
          },
          { signal: lifetime.signal }
        );
      } else {
        if (entryPath === selected) {
          button.setAttribute("aria-current", "page");
        }
        button.addEventListener("click", () => navigate(entryPath), {
          signal: lifetime.signal,
        });
      }
      fragment.append(wrapper);
    }
    if (!disposed) {
      container.replaceChildren(fragment);
    }
  }

  async function refreshTree(reveal = false) {
    if (disposed) {
      return;
    }
    const revision = ++treeRevision;
    if (reveal) {
      const ancestors = selected.split("/").slice(0, -1);
      ancestors.forEach((_, index) => expanded.add(ancestors.slice(0, index + 1).join("/")));
    }
    const content = document.createElement("div");
    try {
      await directory("", content);
    } catch (error) {
      content.replaceChildren(message(errorMessage(error), true));
    }
    if (revision !== treeRevision) {
      return;
    }
    const parent = tree.parentElement;
    if (!parent) {
      throw new Error("Viewer tree has no parent");
    }
    const scroll = parent.scrollTop;
    tree.replaceChildren(...content.childNodes);
    const currentParent = tree.parentElement;
    if (!currentParent) {
      throw new Error("Viewer tree has no parent");
    }
    currentParent.scrollTop = scroll;
    if (reveal) {
      tree.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }

  /**
   * @param {HTMLElement} container
   * @param {number} revision
   * @returns {Promise<void>} When diagram rendering has settled.
   */
  async function diagrams(container, revision) {
    const nodes = [...container.querySelectorAll(".mermaid")];
    if (!nodes.length) {
      return;
    }
    try {
      if (!mermaid) {
        const module = await loadMermaid();
        mermaid = module.default;
      }
      if (disposed || revision !== generation) {
        return;
      }
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        fontFamily: "Source Sans 3",
        themeVariables: {
          fontFamily: "Source Sans 3",
          primaryTextColor: theme === "dark" ? "#e0e8f2" : "#24292f",
          secondaryTextColor: theme === "dark" ? "#e0e8f2" : "#24292f",
          tertiaryTextColor: theme === "dark" ? "#e0e8f2" : "#24292f",
          textColor: theme === "dark" ? "#e0e8f2" : "#24292f",
        },
        themeCSS:
          ".nodeLabel,.edgeLabel,.cluster-label,.titleText,.labelText,.messageText,.actor,text{font-family:'Source Sans 3',sans-serif;font-weight:600}",
        sequence: Object.fromEntries(
          ["actor", "note", "message"].map((name) => [`${name}FontFamily`, "Source Sans 3"])
        ),
        journey: {
          taskFontFamily: "Source Sans 3",
          titleFontFamily: "Source Sans 3",
        },
        timeline: { taskFontFamily: "Source Sans 3" },
        c4: Object.fromEntries(
          [
            "person",
            "external_person",
            "system",
            "external_system",
            "system_db",
            "external_system_db",
            "system_queue",
            "external_system_queue",
            "boundary",
            "message",
            "container",
            "external_container",
            "container_db",
            "external_container_db",
            "container_queue",
            "external_container_queue",
            "component",
            "external_component",
            "component_db",
            "external_component_db",
            "component_queue",
            "external_component_queue",
          ].map((name) => [`${name}FontFamily`, "Source Sans 3"])
        ),
        theme: theme === "dark" ? "dark" : "default",
        suppressErrorRendering: true,
      });
      for (const [index, node] of nodes.entries()) {
        if (revision !== generation) {
          return;
        }
        if (!(node instanceof host.HTMLElement) && !(node instanceof host.SVGElement)) {
          continue;
        }
        const { diagram } = node.dataset;
        try {
          if (diagram === undefined) {
            throw new Error("Diagram source is missing");
          }
          const { svg } = await mermaid.render(`diagram-${revision}-${index}`, diagram);
          if (revision === generation) {
            node.innerHTML = svg;
            const rendered = node.querySelector("svg");
            if (!rendered || !viewers) {
              throw new Error("Diagram renderer did not produce an SVG");
            }
            viewers.diagram(rendered, index);
          }
        } catch (error) {
          if (disposed || revision !== generation) {
            return;
          }
          node.replaceChildren(
            message(`Diagram could not be rendered: ${errorMessage(error)}`, true),
            message(diagram ?? "")
          );
        }
      }
    } catch (error) {
      if (disposed || revision !== generation) {
        return;
      }
      for (const node of nodes) {
        node.replaceChildren(message(errorMessage(error), true));
      }
    }
  }

  async function display(preserve = false, anchor = "") {
    if (disposed) {
      return;
    }
    const revision = ++generation;
    const scroll = preserve ? panel.scrollTop : 0;
    const container = document.createElement("div");
    container.className = "document";
    if (!selected) {
      viewers?.dispose();
      viewers = undefined;
      renderedFile = "";
      mediaState = { expanded: null, items: new Map() };
      container.append(message("Choose a file from the sidebar."));
      panel.replaceChildren(container);
      panel.scrollTop = 0;
      return;
    }
    try {
      const file = await api(`file?path=${encodeURIComponent(selected)}`);
      if (revision !== generation) {
        return;
      }
      if (file === undefined) {
        throw new TypeError("Invalid file response: undefined");
      }
      if (
        typeof file !== "object" ||
        file === null ||
        !("kind" in file) ||
        typeof file.kind !== "string" ||
        !("path" in file) ||
        typeof file.path !== "string" ||
        !("url" in file) ||
        typeof file.url !== "string" ||
        ("html" in file && typeof file.html !== "string") ||
        ("text" in file && typeof file.text !== "string") ||
        ("name" in file && typeof file.name !== "string")
      ) {
        throw new TypeError("Invalid file response");
      }
      const kind = file.kind;
      const html = "html" in file && typeof file.html === "string" ? file.html : "";
      const text = "text" in file && typeof file.text === "string" ? file.text : "";
      const name = "name" in file && typeof file.name === "string" ? file.name : undefined;
      const title = document.createElement("div");
      title.className = "file-title";
      title.textContent = file.path;
      container.append(title);
      if (kind === "markdown") {
        const content = document.createElement("article");
        content.innerHTML = html;
        addCopyActions(content);
        for (const link of content.querySelectorAll("a[href]")) {
          const href = link.getAttribute("href");
          if (
            link instanceof host.HTMLAnchorElement &&
            href !== null &&
            !link.hasAttribute("data-file") &&
            /^[hH][tT][tT][pP][sS]?:/u.test(href)
          ) {
            link.target = "_blank";
            link.rel = "noopener noreferrer";
          }
        }
        const rawPath = new URL("api/raw", location.href).pathname;
        for (const image of content.querySelectorAll("img")) {
          const imageSource = image.getAttribute("src");
          if (imageSource === null) {
            continue;
          }
          const asset = new URL(imageSource, location.href);
          if (asset.origin === location.origin && asset.pathname === rawPath) {
            asset.searchParams.set("revision", String(revision));
            image.src = asset.href;
          }
        }
        container.append(content);
      } else if (kind === "text") {
        let highlighted;
        if (html) {
          const template = document.createElement("template");
          template.innerHTML = html;
          const pre = template.content.firstElementChild;
          const code = pre?.matches("pre") ? pre.querySelector(":scope > code") : null;
          if (template.content.children.length === 1 && pre?.matches("pre") && code && code.textContent === text) {
            addCopyAction(pre);
            container.append(template.content);
            highlighted = true;
          }
        }
        if (!highlighted) {
          const pre = document.createElement("pre");
          const code = document.createElement("code");
          code.textContent = text;
          pre.append(code);
          addCopyAction(pre);
          container.append(pre);
        }
      } else if (kind === "image" || kind === "pdf" || kind === "audio" || kind === "video") {
        const element = document.createElement({ audio: "audio", image: "img", pdf: "iframe", video: "video" }[kind]);
        element.setAttribute("src", `${file.url}&revision=${revision}`);
        if ((kind === "image" || kind === "pdf") && name === undefined) {
          throw new TypeError("Invalid file response");
        }
        if (kind === "image" && name !== undefined) {
          element.setAttribute("alt", name);
        }
        if (kind === "pdf" && name !== undefined) {
          element.setAttribute("title", name);
        }
        if (kind === "audio" || kind === "video") {
          element.setAttribute("controls", "");
        }
        container.append(element);
      } else {
        container.append(message("This file is available to download."));
      }
      const download = document.createElement("a");
      download.href = `${file.url}&download=1`;
      download.textContent = "Download file";
      container.append(download);
      const keepMedia = preserve && renderedFile === file.path;
      viewers?.dispose(keepMedia);
      if (!keepMedia) {
        mediaState = { expanded: null, items: new Map() };
      }
      renderedFile = file.path;
      panel.replaceChildren(container);
      await fontsReady;
      await document.fonts?.ready;
      if (disposed || revision !== generation) {
        return;
      }
      viewers = makeViewers(mediaState);
      for (const image of container.querySelectorAll("img")) {
        viewers.image(image);
      }
      panel.scrollTop = scroll;
      await diagrams(container, revision);
      if (revision === generation) {
        viewers.complete();
        panel.scrollTop = scroll;
        if (anchor) {
          container.querySelector(`[id="${CSS.escape(anchor)}"]`)?.scrollIntoView();
        }
      }
    } catch (error) {
      if (revision !== generation) {
        return;
      }
      viewers?.dispose();
      viewers = undefined;
      container.append(message(errorMessage(error), true));
      panel.replaceChildren(container);
      panel.scrollTop = scroll;
    }
  }

  /**
   * @param {string} path
   * @param {string} [anchor]
   * @param {boolean} [push]
   * @param {boolean} [record]
   * @returns {Promise<void>} When navigation has settled.
   */
  async function navigate(path, anchor = "", push = true, record = true) {
    if (disposed) {
      return;
    }
    selected = path;
    if (record) {
      fileHistory.visit(path);
    }
    if (push) {
      const address = new URL(location.href);
      address.searchParams.set("file", selected);
      address.hash = anchor;
      history.pushState(null, "", address);
    }
    await Promise.all([display(false, anchor), refreshTree(true)]);
    subscribe();
  }

  // Moves to the neighbouring history entry, skipping files that cannot be
  // opened. A probe that fails drops its entry and the next one is tried.
  /** @param {number} step */
  async function stepHistory(step) {
    for (;;) {
      const target = fileHistory.peek(step);
      if (target === null || target === undefined) {
        return;
      }
      let opened = true;
      try {
        await api(`file?path=${encodeURIComponent(target)}`);
      } catch {
        opened = false;
      }
      if (disposed) {
        return;
      }
      // Another visit may have changed the history while the probe ran.
      if (fileHistory.peek(step) !== target) {
        continue;
      }
      if (!opened) {
        fileHistory.drop(target);
        continue;
      }
      fileHistory.move(step);
      await navigate(target, "", true, false);
      return;
    }
  }

  // Browser Back and Forward move through the entries already recorded, so
  // they move the position instead of recording a visit.
  /** @param {string} path */
  function syncHistoryPosition(path) {
    if (path === fileHistory.current) {
      return;
    }
    if (fileHistory.peek(-1) === path) {
      fileHistory.move(-1);
    } else if (fileHistory.peek(1) === path) {
      fileHistory.move(1);
    } else {
      fileHistory.visit(path);
    }
  }

  const finder = createFileFinder({
    AbortController: host.AbortController,
    clearTimeout,
    document,
    fetch,
    navigate,
    setTimeout,
    signal: lifetime.signal,
  });

  async function refresh() {
    if (disposed) {
      return;
    }
    if (refreshing) {
      refreshAgain = true;
      return;
    }
    refreshing = true;
    try {
      do {
        refreshAgain = false;
        await Promise.all([refreshTree(), display(true)]);
      } while (refreshAgain && !disposed);
    } finally {
      refreshing = false;
    }
  }

  function subscribe(force = false) {
    if (disposed) {
      return;
    }
    const query = new URLSearchParams({
      dirs: JSON.stringify([...expanded]),
      path: selected,
    });
    if (query.toString() === subscription && !force) {
      return;
    }
    subscription = query.toString();
    clearTimeout(reconnectTimer);
    source?.close();
    const stream = new EventSource(`api/events?${query}`);
    source = stream;
    stream.addEventListener("open", () => {
      if (disposed || source !== stream) {
        return;
      }
      clearTimeout(reconnectTimer);
      reconnectDelay = INITIAL_RECONNECT_DELAY_MS;
      watchFailure = "";
      status.textContent = "Live";
      refresh();
    });
    stream.addEventListener("change", () => {
      if (!disposed && source === stream) {
        refresh();
      }
    });
    stream.addEventListener("watch-error", (event) => {
      if (disposed || source !== stream) {
        return;
      }
      try {
        /** @type {unknown} */
        const payload = typeof event.data === "string" ? JSON.parse(event.data) : undefined;
        if (
          typeof payload !== "object" ||
          payload === null ||
          !("message" in payload) ||
          typeof payload.message !== "string"
        ) {
          throw new TypeError("Invalid watcher error");
        }
        watchFailure = payload.message;
      } catch {
        watchFailure = "Live update watcher failed; reconnecting";
      }
      status.textContent = watchFailure;
    });
    stream.addEventListener("error", () => {
      if (disposed || source !== stream) {
        return;
      }
      status.textContent = watchFailure || "Reconnecting…";
      stream.close();
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => subscribe(true), reconnectDelay);
      reconnectDelay = Math.min(reconnectDelay * RECONNECT_BACKOFF_MULTIPLIER, MAX_RECONNECT_DELAY_MS);
    });
  }

  themeToggle.addEventListener(
    "click",
    async () => {
      theme = theme === "dark" ? "light" : "dark";
      try {
        host.localStorage.setItem("media-glance.theme", theme);
      } catch {
        // Keep the explicit choice for this tab when persistence is denied.
      }
      applyTheme();
      await display(true);
    },
    { signal: lifetime.signal }
  );
  function toggleSidebar() {
    sidebar = sidebar === "shown" ? "hidden" : "shown";
    try {
      host.localStorage.setItem("media-glance.sidebar", sidebar);
    } catch {
      // Keep the explicit choice for this tab when persistence is denied.
    }
    applySidebar();
  }
  /** @param {KeyboardEvent} event */
  function sidebarShortcut(event) {
    const modifier = apple ? event.metaKey : event.ctrlKey;
    const other = apple ? event.ctrlKey : event.metaKey;
    if (
      !modifier ||
      other ||
      event.altKey ||
      event.shiftKey ||
      event.key.toLowerCase() !== "b" ||
      finderDialog.open ||
      (event.target instanceof host.Element && event.target.closest(editableTarget))
    ) {
      return;
    }
    event.preventDefault();
    toggleSidebar();
  }
  sidebarToggle.addEventListener("click", toggleSidebar, {
    signal: lifetime.signal,
  });
  document.addEventListener("keydown", sidebarShortcut, {
    signal: lifetime.signal,
  });
  /** @param {KeyboardEvent} event */
  function historyShortcut(event) {
    const key = event.key.toLowerCase();
    if (
      !event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey ||
      (key !== "o" && key !== "i") ||
      finderDialog.open ||
      (event.target instanceof host.Element && event.target.closest(editableTarget))
    ) {
      return;
    }
    event.preventDefault();
    void stepHistory(key === "o" ? -1 : 1);
  }
  document.addEventListener("keydown", historyShortcut, {
    signal: lifetime.signal,
  });
  /** @type {{pointerId: number, startX: number, startWidth: number} | null} */
  let drag = null;
  sidebarResizer.addEventListener(
    "pointerdown",
    (event) => {
      if (!event.isPrimary || event.button !== 0) {
        return;
      }
      drag = {
        pointerId: event.pointerId,
        startWidth: currentSidebarWidth(),
        startX: event.clientX,
      };
      sidebarResizer.setPointerCapture(event.pointerId);
      layout.dataset.resizing = "";
      event.preventDefault();
    },
    { signal: lifetime.signal }
  );
  sidebarResizer.addEventListener(
    "pointermove",
    (event) => {
      if (drag?.pointerId !== event.pointerId) {
        return;
      }
      sidebarWidth = clampWidth(drag.startWidth + event.clientX - drag.startX, sidebarLimits());
      applySidebarWidth();
    },
    { signal: lifetime.signal }
  );
  /** @param {PointerEvent} event */
  function endDrag(event) {
    if (drag?.pointerId !== event.pointerId) {
      return;
    }
    drag = null;
    delete layout.dataset.resizing;
    try {
      sidebarResizer.releasePointerCapture(event.pointerId);
    } catch {
      // The browser already released the capture when the pointer went away.
    }
    saveSidebarWidth();
  }
  sidebarResizer.addEventListener("pointerup", endDrag, {
    signal: lifetime.signal,
  });
  sidebarResizer.addEventListener("pointercancel", endDrag, {
    signal: lifetime.signal,
  });
  sidebarResizer.addEventListener(
    "dblclick",
    () => {
      sidebarWidth = null;
      applySidebarWidth();
      saveSidebarWidth();
    },
    { signal: lifetime.signal }
  );
  sidebarResizer.addEventListener(
    "keydown",
    (event) => {
      const limits = sidebarLimits();
      const next = nextWidth(currentSidebarWidth(limits), event.key, event.shiftKey, limits);
      if (next === null) {
        return;
      }
      event.preventDefault();
      sidebarWidth = next;
      applySidebarWidth();
      saveSidebarWidth();
    },
    { signal: lifetime.signal }
  );
  window.addEventListener(
    "resize",
    () => {
      if (sidebarWidth !== null) {
        sidebarWidth = clampWidth(sidebarWidth, sidebarLimits());
      }
      applySidebarWidth();
    },
    { signal: lifetime.signal }
  );
  document.addEventListener(
    "click",
    async (event) => {
      if (!(event.target instanceof host.Element)) {
        return;
      }
      const button = event.target.closest("[data-copy-code]");
      if (!(button instanceof host.HTMLButtonElement)) {
        return;
      }
      const code = button.parentElement?.querySelector(":scope > code");
      const feedback = button.parentElement?.querySelector("[role=status]");
      if (!code || !feedback) {
        return;
      }
      const revision = generation;
      button.disabled = true;
      let result;
      try {
        await host.navigator.clipboard.writeText(code.textContent ?? "");
        result = "Copied";
      } catch {
        result = "Copy failed";
      }
      if (!disposed && button.isConnected && revision === generation) {
        feedback.textContent = result;
        button.disabled = false;
      }
    },
    { signal: lifetime.signal }
  );
  panel.addEventListener(
    "click",
    (event) => {
      if (!(event.target instanceof host.Element)) {
        return;
      }
      const link = event.target.closest("a[data-file]");
      if (
        !(link instanceof host.HTMLAnchorElement) ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      const file = link.dataset.file;
      if (file === undefined) {
        return;
      }
      event.preventDefault();
      navigate(file, decodeURIComponent(new URL(link.href).hash.slice(1)));
    },
    { signal: lifetime.signal }
  );
  window.addEventListener(
    "popstate",
    () => {
      const path = new URL(location.href).searchParams.get("file") ?? "";
      syncHistoryPosition(path);
      return navigate(path, decodeURIComponent(location.hash.slice(1)), false, false);
    },
    { signal: lifetime.signal }
  );
  function dispose() {
    if (disposed) {
      return;
    }
    disposed = true;
    finder.dispose();
    lifetime.abort();
    generation++;
    treeRevision++;
    clearTimeout(reconnectTimer);
    source?.close();
    source = null;
    viewers?.dispose();
  }
  window.addEventListener("pagehide", dispose, { signal: lifetime.signal });

  const controller = { dispose, navigate, refresh, subscribe };
  try {
    const info = await api("info");
    if (disposed) {
      return controller;
    }
    if (typeof info !== "object" || info === null || !("root" in info) || typeof info.root !== "string") {
      throw new TypeError("Invalid info response");
    }
    const workspace = document.querySelector("#workspace");
    if (!workspace) {
      throw new Error("Viewer workspace label is missing");
    }
    workspace.textContent = info.root.split("/").filter(Boolean).at(-1) ?? "";
    document.title = `${info.root.split("/").filter(Boolean).at(-1)} · Workspace media`;
    await Promise.all([refreshTree(true), display(false, decodeURIComponent(location.hash.slice(1)))]);
    subscribe();
  } catch (error) {
    if (disposed) {
      return controller;
    }
    status.textContent = "Unavailable";
    panel.replaceChildren(message(errorMessage(error), true));
  }

  return controller;
}
