import assert from "node:assert/strict";
import test, { afterEach, mock } from "node:test";
import { JSDOM } from "jsdom";

afterEach(() => {
  mock.reset();
});

const CUSTOMER_ATTRIBUTE_ROWS = 2;
const DIAGNOSTIC_PREVIEW_LENGTH = 160;

// The vendored renderer measures text and reads layout through browser APIs that jsdom lacks, so this supplies fixed
// measurements. Nothing here reaches the network, the file system, or the clock.
const behaviourRenderErDom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
});
const behaviourRenderErWindow = behaviourRenderErDom.window;
const FIXTURE_WIDTH = 50;
const FIXTURE_HEIGHT = 16;
/** @returns {DOMRect} The fixed fixture measurement. */
function fixtureRect() {
  return {
    bottom: FIXTURE_HEIGHT,
    height: FIXTURE_HEIGHT,
    left: 0,
    right: FIXTURE_WIDTH,
    toJSON() {
      return {
        bottom: FIXTURE_HEIGHT,
        height: FIXTURE_HEIGHT,
        left: 0,
        right: FIXTURE_WIDTH,
        top: 0,
        width: FIXTURE_WIDTH,
        x: 0,
        y: 0,
      };
    },
    top: 0,
    width: FIXTURE_WIDTH,
    x: 0,
    y: 0,
  };
}
Object.defineProperty(behaviourRenderErWindow.SVGElement.prototype, "getBBox", {
  configurable: true,
  enumerable: true,
  value: fixtureRect,
  writable: true,
});
Object.defineProperty(behaviourRenderErWindow.SVGElement.prototype, "getComputedTextLength", {
  configurable: true,
  enumerable: true,
  value: () => FIXTURE_WIDTH,
  writable: true,
});
behaviourRenderErWindow.HTMLElement.prototype.getBoundingClientRect = fixtureRect;
behaviourRenderErWindow.matchMedia = (media) =>
  Object.assign(new behaviourRenderErWindow.EventTarget(), {
    addListener: mock.fn(),
    matches: false,
    media,
    onchange: null,
    removeListener: mock.fn(),
  });
/** @type {unknown} */
const providedCss = behaviourRenderErWindow.CSS;
Object.assign(globalThis, {
  CSS: providedCss ?? { escape: String },
  CSSStyleSheet: behaviourRenderErWindow.CSSStyleSheet,
  DOMParser: behaviourRenderErWindow.DOMParser,
  Element: behaviourRenderErWindow.Element,
  Event: behaviourRenderErWindow.Event,
  HTMLElement: behaviourRenderErWindow.HTMLElement,
  MutationObserver: behaviourRenderErWindow.MutationObserver,
  SVGElement: behaviourRenderErWindow.SVGElement,
  SVGGraphicsElement: behaviourRenderErWindow.SVGGraphicsElement,
  SVGSVGElement: behaviourRenderErWindow.SVGSVGElement,
  XMLSerializer: behaviourRenderErWindow.XMLSerializer,
  document: behaviourRenderErWindow.document,
  getComputedStyle: behaviourRenderErWindow.getComputedStyle.bind(behaviourRenderErWindow),
  window: behaviourRenderErWindow,
});

const { default: behaviourRenderErMermaid } = await import("#web/vendor/mermaid.esm.min.mjs");
behaviourRenderErMermaid.initialize({
  securityLevel: "strict",
  startOnLoad: false,
  theme: "default",
});

// @scenario specs/behaviours/mermaid.feature: An explicit fill on an ER entity applies to every attribute row
void test("behaviour render: an explicit fill on an ER entity reaches every attribute row of the vendored renderer", async () => {
  const source =
    "erDiagram\n    CUSTOMER {\n        string name\n        string email\n    }\n    style CUSTOMER fill:#604080,color:#FFFFFF\n";
  const { svg } = await behaviourRenderErMermaid.render("behaviour-render-er-0", source);
  const host = behaviourRenderErWindow.document.createElement("div");
  host.innerHTML = svg;
  const rows = [...host.querySelectorAll(".row-rect-odd path, .row-rect-even path")].filter(
    (path) => path.getAttribute("fill") !== "none"
  );
  assert.equal(rows.length, CUSTOMER_ATTRIBUTE_ROWS, "CUSTOMER has two attribute rows");
  for (const row of rows) {
    const painted = row.getAttribute("fill") === "#604080" || /fill:\s*#604080/u.test(row.getAttribute("style") ?? "");
    assert.ok(painted, `an attribute row lost the explicit fill: ${row.outerHTML.slice(0, DIAGNOSTIC_PREVIEW_LENGTH)}`);
  }
});
