import assert from "node:assert/strict";
import test, { afterEach, mock } from "node:test";
import { JSDOM } from "jsdom";

/** @import { DOMWindow } from "jsdom" */
import { boot } from "#web/app.js";
import { drainMicrotasks } from "./microtasks.mjs";

afterEach(() => {
  mock.reset();
});

const FAILING_DIAGRAM_COUNT = 2;
const RENDER_SETTLE_MICROTASK_TURNS = 100;

/** @this {HTMLDialogElement} */
function showModal() {
  this.open = true;
}

/** @this {HTMLDialogElement} */
function close() {
  this.open = false;
}

const behaviourRenderMarkup =
  '<header><button id="sidebar-toggle" type="button" aria-controls="sidebar" aria-expanded="true">Hide sidebar</button><b id="workspace"></b><span id="status"></span><button id="search-files" type="button">Search files</button><button id="theme-toggle" type="button">Light mode</button></header><dialog id="file-finder" aria-labelledby="file-finder-title"><h2 id="file-finder-title">Search files</h2><label for="file-finder-query">File name or path</label><input id="file-finder-query" type="search" aria-controls="file-finder-results" /><p id="file-finder-status" role="status"></p><div id="file-finder-results" role="listbox" aria-label="Files"></div><button id="file-finder-close" type="button">Close</button></dialog><div class="layout"><nav id="sidebar"><div id="tree"></div></nav><div id="sidebar-resizer" role="separator" aria-orientation="vertical" aria-controls="sidebar" aria-label="Resize sidebar" aria-valuemin="176" aria-valuemax="640" aria-valuenow="272" tabindex="0"></div><main id="panel"></main></div>';

/**
 * @template T - Expected value.
 * @param {T | null | undefined} value
 * @returns {T} The required fixture value.
 */
function required(value) {
  assert.ok(value !== null && value !== undefined, "Expected fixture value");
  return value;
}

/**
 * @param {{fail?: string, parseError?: string}} [options]
 * @returns {{calls: {loads: number, configs: Array<{fontFamily?: string, securityLevel?: string, themeCSS?: string, themeVariables?: {textColor?: string, primaryTextColor?: string}}>,
 *   sources: string[]}, load: NonNullable<import("../../web/app.js").AppHost["loadMermaid"]>}} The renderer fixture.
 */
function behaviourRenderMermaid({ fail = "", parseError = "" } = {}) {
  /** @type {{loads: number, configs: Array<{fontFamily?: string, securityLevel?: string, themeCSS?: string, themeVariables?: {textColor?: string, primaryTextColor?: string}}>, sources: string[]}} */
  const calls = { configs: [], loads: 0, sources: [] };
  return {
    calls,
    load: async () => {
      calls.loads += 1;
      if (fail) {
        throw new Error(fail);
      }
      return {
        default: {
          initialize(config) {
            calls.configs.push(config);
          },
          async render(id, source) {
            calls.sources.push(source);
            if (parseError && source.includes(parseError)) {
              throw new Error("Parse error");
            }
            return { svg: `<svg data-diagram-id="${id}"></svg>` };
          },
        },
      };
    },
  };
}

const mediaViewers = () => ({
  complete: mock.fn(),
  diagram: mock.fn(),
  dispose: mock.fn(),
  image: mock.fn(),
});

/**
 * @param {unknown} value
 * @returns {Response} The fixture response.
 */
function jsonResponse(value) {
  return Object.assign(new Response(null), { json: () => Promise.resolve(value) });
}

/**
 * @returns {object} The fake observer, whose methods are mocks.
 */
function FakeResizeObserver() {
  return { disconnect: mock.fn(), observe: mock.fn() };
}

/**
 * @param {{files?: Record<string, {path: string, kind: string, url: string, html?: string, text?: string} | Error>,
 *   mermaid?: ReturnType<typeof behaviourRenderMermaid>, prefersDark?: boolean, location?: string}} [options]
 * @returns {{dom: JSDOM, mermaid: ReturnType<typeof behaviourRenderMermaid>, requests: string[], w: DOMWindow & {CSS: import("../../web/app.js").AppHost["CSS"], EventSource: import("../../web/app.js").AppHost["EventSource"], matchMedia: import("../../web/app.js").AppHost["matchMedia"], mediaViewers: NonNullable<import("../../web/app.js").AppHost["mediaViewers"]>}}}
 */
function behaviourRenderFixture({
  files = {},
  mermaid = behaviourRenderMermaid(),
  prefersDark = false,
  location = "http://127.0.0.1:57300/v/token/?file=doc.md",
} = {}) {
  const dom = new JSDOM(behaviourRenderMarkup, { url: location });
  const w = dom.window;
  w.HTMLElement.prototype.scrollIntoView = mock.fn();
  w.HTMLDialogElement.prototype.showModal = showModal;
  w.HTMLDialogElement.prototype.close = close;
  /** @type {import("../../web/app.js").AppHost["CSS"]} */
  const CSS = { escape: (value) => value };
  /** @type {import("../../web/app.js").AppHost["matchMedia"]} */
  const matchMedia = (query) => ({
    matches: query.includes("dark") ? prefersDark : false,
  });
  /** @type {string[]} */
  const requests = [];
  w.ResizeObserver = FakeResizeObserver;
  w.fetch = async (route) => {
    assert.ok(typeof route === "string", "Viewer requests use string routes");
    requests.push(route);
    const url = new URL(route, w.location.href);
    const path = url.searchParams.get("path") ?? "";
    if (url.pathname.endsWith("/info")) {
      return jsonResponse({ root: "/synthetic/workspace" });
    }
    if (url.pathname.endsWith("/tree")) {
      return jsonResponse({ entries: [] });
    }
    const result = files[path];
    if (result instanceof Error) {
      return new Response(result.message, { status: 500 });
    }
    return jsonResponse(result);
  };
  const EventSource = class {
    addEventListener = mock.fn();
    close = mock.fn();
  };
  w.setTimeout = () => 0;
  w.clearTimeout = mock.fn();
  w.loadMermaid = mermaid.load;

  return { dom, mermaid, requests, w: Object.assign(w, { CSS, EventSource, matchMedia, mediaViewers }) };
}

function behaviourRenderSettle() {
  // The fixture runs its events on promise chains, so yielding a fixed number of turns drains them.
  return drainMicrotasks(RENDER_SETTLE_MICROTASK_TURNS);
}

/**
 * @param {string} html
 * @param {string} path
 * @returns {{path: string, kind: string, html: string, url: string}} The markdown fixture.
 */
const behaviourRenderMarkdown = (html, path = "doc.md") => ({
  html,
  kind: "markdown",
  path,
  url: `api/raw?path=${encodeURIComponent(path)}`,
});

// @scenario specs/behaviours/mermaid.feature: A fenced mermaid block is shown as a rendered diagram
void test("behaviour render: a mermaid block receives the svg that the renderer returns", async () => {
  const mermaid = behaviourRenderMermaid();
  const f = behaviourRenderFixture({
    files: {
      "doc.md": behaviourRenderMarkdown(
        '<div class="mermaid" data-diagram="flowchart LR; A--&gt;B"><pre>flowchart LR; A--&gt;B</pre></div>'
      ),
    },
    mermaid,
  });
  const app = await boot(f.w);
  await behaviourRenderSettle();
  const svg = f.w.document.querySelector(".mermaid svg");
  assert.ok(svg, "the block must hold the svg the renderer returned");
  assert.deepEqual(mermaid.calls.sources, ["flowchart LR; A-->B"]);
  app.dispose();
  f.dom.window.close();
});

// @scenario specs/behaviours/mermaid.feature: A page without a diagram does not load the diagram renderer
void test("behaviour render: a page without a mermaid block never requests the renderer", async () => {
  const mermaid = behaviourRenderMermaid();
  const f = behaviourRenderFixture({
    files: {
      "doc.md": behaviourRenderMarkdown("<h1>Plain page</h1><p>No diagram here.</p>"),
    },
    mermaid,
  });
  const app = await boot(f.w);
  await behaviourRenderSettle();
  assert.equal(required(f.w.document.querySelector("h1")).textContent, "Plain page");
  assert.equal(mermaid.calls.loads, 0);
  app.dispose();
  f.dom.window.close();
});

// @scenario specs/behaviours/mermaid.feature: Diagrams are rendered at the Mermaid strict security level
void test("behaviour render: the renderer is initialised with the strict security level", async () => {
  const mermaid = behaviourRenderMermaid();
  const f = behaviourRenderFixture({
    files: {
      "doc.md": behaviourRenderMarkdown('<div class="mermaid" data-diagram="A"><pre>A</pre></div>'),
    },
    mermaid,
  });
  const app = await boot(f.w);
  await behaviourRenderSettle();
  assert.ok(mermaid.calls.configs.length > 0, "the renderer must be initialised");
  for (const config of mermaid.calls.configs) {
    assert.equal(config.securityLevel, "strict");
  }
  app.dispose();
  f.dom.window.close();
});

// @scenario specs/behaviours/mermaid.feature: Diagram labels are drawn in semibold Source Sans 3
void test("behaviour render: diagram labels get Source Sans 3 at weight 600 in the renderer theme", async () => {
  const mermaid = behaviourRenderMermaid();
  const f = behaviourRenderFixture({
    files: {
      "doc.md": behaviourRenderMarkdown('<div class="mermaid" data-diagram="A"><pre>A</pre></div>'),
    },
    mermaid,
  });
  const app = await boot(f.w);
  await behaviourRenderSettle();
  const [config] = mermaid.calls.configs;
  assert.ok(config);
  assert.equal(config.fontFamily, "Source Sans 3");
  assert.match(required(config.themeCSS), /\.nodeLabel[^{]*\{[^}]*font-family:'Source Sans 3'[^}]*font-weight:600/u);
  app.dispose();
  f.dom.window.close();
});

// @scenario specs/behaviours/mermaid.feature: Diagram text colour follows the light or dark theme
for (const [mode, colour] of [
  ["light", "#24292f"],
  ["dark", "#e0e8f2"],
]) {
  void test(`behaviour render: diagram text is ${colour} in ${mode} mode`, async () => {
    const mermaid = behaviourRenderMermaid();
    const f = behaviourRenderFixture({
      files: {
        "doc.md": behaviourRenderMarkdown('<div class="mermaid" data-diagram="A"><pre>A</pre></div>'),
      },
      mermaid,
      prefersDark: mode === "dark",
    });
    const app = await boot(f.w);
    await behaviourRenderSettle();
    const [config] = mermaid.calls.configs;
    assert.ok(config);
    assert.equal(required(config.themeVariables).textColor, colour);
    assert.equal(required(config.themeVariables).primaryTextColor, colour);
    app.dispose();
    f.dom.window.close();
  });
}

// @scenario specs/behaviours/mermaid.feature: A diagram that cannot be drawn shows the render error and its source
void test("behaviour render: an invalid diagram shows the error message and keeps its source text", async () => {
  const f = behaviourRenderFixture({
    files: {
      "doc.md": behaviourRenderMarkdown(
        '<div class="mermaid" data-diagram="not a diagram !!!"><pre>not a diagram !!!</pre></div>'
      ),
    },
    mermaid: behaviourRenderMermaid({ parseError: "not a diagram" }),
  });
  const app = await boot(f.w);
  await behaviourRenderSettle();
  const block = required(f.w.document.querySelector(".mermaid"));
  assert.equal(block.querySelector("svg"), null);
  assert.equal(required(block.querySelector("p.error")).textContent, "Diagram could not be rendered: Parse error");
  assert.ok(block.textContent.includes("not a diagram !!!"), "source text must stay visible");
  app.dispose();
  f.dom.window.close();
});

// @scenario specs/behaviours/mermaid.feature: Every diagram shows the load error when the diagram renderer cannot load
void test("behaviour render: a renderer that fails to load puts the error in every diagram", async () => {
  const f = behaviourRenderFixture({
    files: {
      "doc.md": behaviourRenderMarkdown(
        '<div class="mermaid" data-diagram="A"><pre>A</pre></div><div class="mermaid" data-diagram="B"><pre>B</pre></div>'
      ),
    },
    mermaid: behaviourRenderMermaid({ fail: "renderer module failed" }),
  });
  const app = await boot(f.w);
  await behaviourRenderSettle();
  const blocks = [...f.w.document.querySelectorAll(".mermaid")];
  assert.equal(blocks.length, FAILING_DIAGRAM_COUNT);
  for (const block of blocks) {
    assert.equal(block.querySelector("svg"), null);
    assert.equal(required(block.querySelector("p.error")).textContent, "renderer module failed");
  }
  app.dispose();
  f.dom.window.close();
});

// @scenario specs/behaviours/markdown-and-code.feature: A link to another local file opens inside the viewer
void test("behaviour render: a local document link opens in the panel and keeps the viewer page", async () => {
  const f = behaviourRenderFixture({
    files: {
      "doc.md": behaviourRenderMarkdown('<p><a href="?file=plan.md" data-file="plan.md">Plan</a></p>'),
      "plan.md": behaviourRenderMarkdown("<h1>Plan heading</h1>", "plan.md"),
    },
  });
  const app = await boot(f.w);
  await behaviourRenderSettle();
  const before = f.w.location.pathname;
  const anchor = f.w.document.querySelector("a[data-file]");
  assert.ok(anchor instanceof f.w.HTMLAnchorElement);
  anchor.click();
  await behaviourRenderSettle();
  assert.equal(required(f.w.document.querySelector(".file-title")).textContent, "plan.md");
  assert.equal(required(f.w.document.querySelector("article h1")).textContent, "Plan heading");
  assert.equal(f.w.location.pathname, before);
  app.dispose();
  f.dom.window.close();
});

/** @type {Array<[string, string]>} */
const linkCases = [
  ["plan.md", "plan.md"],
  ["notes/todo.md", "notes/todo.md"],
];
// @scenario specs/behaviours/markdown-and-code.feature: A local link resolves from its document or from the workspace root
for (const [link, target] of linkCases) {
  void test(`behaviour render: a link to ${target} opens ${target} in the viewer`, async () => {
    const f = behaviourRenderFixture({
      files: {
        "docs/guide.md": behaviourRenderMarkdown(
          `<p><a href="?file=${encodeURIComponent(link)}" data-file="${link}">Target</a></p>`,
          "docs/guide.md"
        ),
        [link]: behaviourRenderMarkdown(`<h1>${target} heading</h1>`, link),
      },
      location: "http://127.0.0.1:57300/v/token/?file=docs%2Fguide.md",
    });
    const app = await boot(f.w);
    await behaviourRenderSettle();
    const anchor = f.w.document.querySelector("a[data-file]");
    assert.ok(anchor instanceof f.w.HTMLAnchorElement);
    anchor.click();
    await behaviourRenderSettle();
    assert.equal(required(f.w.document.querySelector(".file-title")).textContent, target);
    app.dispose();
    f.dom.window.close();
  });
}

// @scenario specs/behaviours/markdown-and-code.feature: A mailto link keeps its normal mail behaviour
void test("behaviour render: a mailto link keeps its address and opens no new tab", async () => {
  const f = behaviourRenderFixture({
    files: {
      "doc.md": behaviourRenderMarkdown('<p><a id="mail" href="mailto:team@example.org">Email</a></p>'),
    },
  });
  const app = await boot(f.w);
  await behaviourRenderSettle();
  const link = required(f.w.document.querySelector("#mail"));
  assert.equal(link.getAttribute("href"), "mailto:team@example.org");
  assert.equal(link.getAttribute("target"), null);
  assert.equal(link.getAttribute("rel"), null);
  app.dispose();
  f.dom.window.close();
});

/** @type {Array<[string, {path: string, kind: string, url: string, html?: string, text?: string}]>} */
const copyCases = [
  ["a document holds a fenced code block", behaviourRenderMarkdown("<pre><code>fenced</code></pre>")],
  [
    "the workspace holds notes.txt, a plain text file",
    {
      kind: "text",
      path: "notes.txt",
      text: "plain\n",
      url: "api/raw?path=notes.txt",
    },
  ],
];
// @scenario specs/behaviours/markdown-and-code.feature: Code blocks and plain text previews have a Copy button
for (const [label, file] of copyCases) {
  void test(`behaviour render: ${label} has a Copy button`, async () => {
    const f = behaviourRenderFixture({
      files: label.startsWith("a document") ? { "doc.md": file } : { "notes.txt": file },
      location: `http://127.0.0.1:57300/v/token/?file=${label.startsWith("a document") ? "doc.md" : "notes.txt"}`,
    });
    const app = await boot(f.w);
    await behaviourRenderSettle();
    const button = f.w.document.querySelector("pre [data-copy-code]");
    assert.ok(button, "the code block must carry a Copy button");
    assert.equal(button.getAttribute("aria-label"), "Copy code");
    app.dispose();
    f.dom.window.close();
  });
}

// @scenario specs/behaviours/markdown-and-code.feature: Inline code and Mermaid diagrams have no Copy button
void test("behaviour render: inline code and a mermaid diagram have no Copy button", async () => {
  const f = behaviourRenderFixture({
    files: {
      "doc.md": behaviourRenderMarkdown(
        '<p>Inline <code>code</code> here.</p><div class="mermaid" data-diagram="A"><pre>A</pre></div>'
      ),
    },
  });
  const app = await boot(f.w);
  await behaviourRenderSettle();
  assert.equal(f.w.document.querySelectorAll("[data-copy-code]").length, 0);
  assert.ok(f.w.document.querySelector(".mermaid svg"), "the diagram was drawn");
  app.dispose();
  f.dom.window.close();
});

// @scenario specs/behaviours/markdown-and-code.feature: A source file that is not valid UTF-8 is offered only as a download
void test("behaviour render: a file that is not valid UTF-8 says it is available to download", async () => {
  const f = behaviourRenderFixture({
    files: {
      "bad.go": {
        kind: "download",
        path: "bad.go",
        url: "api/raw?path=bad.go",
      },
    },
    location: "http://127.0.0.1:57300/v/token/?file=bad.go",
  });
  const app = await boot(f.w);
  await behaviourRenderSettle();
  const panel = required(f.w.document.querySelector("#panel"));
  assert.ok(required(panel.textContent).includes("This file is available to download."));
  assert.equal(f.w.document.querySelector("#panel a[href*='download=1']") !== null, true);
  app.dispose();
  f.dom.window.close();
});

await test("a renderer response without an SVG shows a diagram error", async () => {
  const mermaid = behaviourRenderMermaid();
  mermaid.load = async () => ({
    default: {
      /** @param {unknown} config */
      initialize(config) {
        assert.ok(config);
      },
      render: async () => ({ svg: "<p>not an SVG</p>" }),
    },
  });
  const f = behaviourRenderFixture({
    files: { "doc.md": behaviourRenderMarkdown('<div class="mermaid" data-diagram="graph TD; A"></div>') },
    mermaid,
  });
  try {
    const app = await boot(f.w);
    const diagram = f.w.document.querySelector(".mermaid");
    assert.ok(diagram);
    assert.ok(diagram.textContent);
    assert.match(diagram.textContent, /Diagram could not be rendered/u);
    app.dispose();
  } finally {
    f.dom.window.close();
  }
});

await test("a diagram without source reports a useful error", async () => {
  const f = behaviourRenderFixture({
    files: { "doc.md": behaviourRenderMarkdown('<div class="mermaid"></div>') },
  });
  try {
    const app = await boot(f.w);
    const diagram = f.w.document.querySelector(".mermaid");
    assert.ok(diagram);
    assert.ok(diagram.textContent);
    assert.match(diagram.textContent, /Diagram source is missing/u);
    app.dispose();
  } finally {
    f.dom.window.close();
  }
});

await test("disposing during a diagram render stops later diagrams", async () => {
  /** @type {PromiseWithResolvers<void>} */
  const renderStarted = Promise.withResolvers();
  /** @type {PromiseWithResolvers<{svg: string}>} */
  const rendering = Promise.withResolvers();
  /** @type {string[]} */
  const sources = [];
  const mermaid = behaviourRenderMermaid();
  mermaid.load = async () => ({
    default: {
      /** @param {unknown} config */
      initialize(config) {
        assert.ok(config);
      },
      /**
       * @param {string} _id
       * @param {string} source
       * @returns {Promise<{svg: string}>}
       */
      render(_id, source) {
        sources.push(source);
        renderStarted.resolve();
        return rendering.promise;
      },
    },
  });
  const f = behaviourRenderFixture({
    files: {
      "doc.md": behaviourRenderMarkdown(
        '<div class="mermaid" data-diagram="A"></div><div class="mermaid" data-diagram="B"></div>'
      ),
    },
    mermaid,
  });
  try {
    const loading = boot(f.w);
    await renderStarted.promise;
    f.w.dispatchEvent(new f.w.Event("pagehide"));
    rendering.resolve({ svg: "<svg></svg>" });
    const app = await loading;
    assert.deepEqual(sources, ["A"]);
    app.dispose();
  } finally {
    f.dom.window.close();
  }
});

await test("a diagram placeholder in an SVG element is rendered", async () => {
  const mermaid = behaviourRenderMermaid();
  const f = behaviourRenderFixture({
    files: { "doc.md": behaviourRenderMarkdown('<svg class="mermaid" data-diagram="A"></svg>') },
    mermaid,
  });
  try {
    const app = await boot(f.w);
    assert.deepEqual(mermaid.calls.sources, ["A"]);
    app.dispose();
  } finally {
    f.dom.window.close();
  }
});

await test("disposing during a failed diagram render ignores the late error", async () => {
  /** @type {PromiseWithResolvers<void>} */
  const started = Promise.withResolvers();
  /** @type {PromiseWithResolvers<{svg: string}>} */
  const rendering = Promise.withResolvers();
  const mermaid = behaviourRenderMermaid();
  mermaid.load = async () => ({
    default: {
      initialize(config) {
        assert.ok(config);
      },
      render() {
        started.resolve();
        return rendering.promise;
      },
    },
  });
  const f = behaviourRenderFixture({
    files: { "doc.md": behaviourRenderMarkdown('<div class="mermaid" data-diagram="A"></div>') },
    mermaid,
  });
  try {
    const loading = boot(f.w);
    await started.promise;
    f.w.dispatchEvent(new f.w.Event("pagehide"));
    rendering.reject(new Error("late render failure"));
    const app = await loading;
    assert.doesNotMatch(f.w.document.body.textContent, /late render failure/u);
    app.dispose();
  } finally {
    f.dom.window.close();
  }
});

await test("disposing while the diagram loader fails ignores the late error", async () => {
  /** @type {PromiseWithResolvers<void>} */
  const started = Promise.withResolvers();
  /** @type {PromiseWithResolvers<Awaited<ReturnType<NonNullable<import("../../web/app.js").AppHost["loadMermaid"]>>>>} */
  const loadingMermaid = Promise.withResolvers();
  const mermaid = behaviourRenderMermaid();
  mermaid.load = () => {
    started.resolve();
    return loadingMermaid.promise;
  };
  const f = behaviourRenderFixture({
    files: { "doc.md": behaviourRenderMarkdown('<div class="mermaid" data-diagram="A"></div>') },
    mermaid,
  });
  try {
    const loading = boot(f.w);
    await started.promise;
    f.w.dispatchEvent(new f.w.Event("pagehide"));
    loadingMermaid.reject(new Error("late loader failure"));
    const app = await loading;
    assert.doesNotMatch(f.w.document.body.textContent, /late loader failure/u);
    app.dispose();
  } finally {
    f.dom.window.close();
  }
});

await test("markdown images without a source do not prevent rendering", async () => {
  const f = behaviourRenderFixture({
    files: { "doc.md": behaviourRenderMarkdown('<p>Document</p><img alt="Missing source">') },
  });
  try {
    const app = await boot(f.w);
    assert.match(f.w.document.querySelector("#panel")?.textContent ?? "", /Document/u);
    assert.equal(f.w.document.querySelector("#panel img")?.getAttribute("src"), null);
    app.dispose();
  } finally {
    f.dom.window.close();
  }
});
