import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";

// The vendored renderer measures text and reads layout through browser APIs that jsdom lacks, so this supplies fixed
// measurements. Nothing here reaches the network, the file system, or the clock.
const behaviourRenderErDom = new JSDOM(
  "<!doctype html><html><body></body></html>",
  {
    pretendToBeVisual: true,
  },
);
const behaviourRenderErWindow = behaviourRenderErDom.window;
behaviourRenderErWindow.SVGElement.prototype.getBBox = () => ({
  x: 0,
  y: 0,
  width: 50,
  height: 16,
});
behaviourRenderErWindow.SVGElement.prototype.getComputedTextLength = () => 50;
behaviourRenderErWindow.HTMLElement.prototype.getBoundingClientRect = () => ({
  x: 0,
  y: 0,
  width: 50,
  height: 16,
  top: 0,
  left: 0,
  right: 50,
  bottom: 16,
});
behaviourRenderErWindow.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
Object.assign(globalThis, {
  window: behaviourRenderErWindow,
  document: behaviourRenderErWindow.document,
  DOMParser: behaviourRenderErWindow.DOMParser,
  Element: behaviourRenderErWindow.Element,
  HTMLElement: behaviourRenderErWindow.HTMLElement,
  SVGElement: behaviourRenderErWindow.SVGElement,
  SVGSVGElement: behaviourRenderErWindow.SVGSVGElement,
  SVGGraphicsElement: behaviourRenderErWindow.SVGGraphicsElement,
  CSSStyleSheet: behaviourRenderErWindow.CSSStyleSheet,
  CSS: behaviourRenderErWindow.CSS ?? { escape: (value) => value },
  MutationObserver: behaviourRenderErWindow.MutationObserver,
  Event: behaviourRenderErWindow.Event,
  XMLSerializer: behaviourRenderErWindow.XMLSerializer,
  getComputedStyle: behaviourRenderErWindow.getComputedStyle.bind(
    behaviourRenderErWindow,
  ),
});

const behaviourRenderErMermaid = (
  await import("../../web/vendor/mermaid.esm.min.mjs")
).default;
behaviourRenderErMermaid.initialize({
  startOnLoad: false,
  securityLevel: "strict",
  theme: "default",
});

// @scenario specs/behaviours/mermaid.feature: An explicit fill on an ER entity applies to every attribute row
test("behaviour render: an explicit fill on an ER entity reaches every attribute row of the vendored renderer", async () => {
  const source =
    "erDiagram\n    CUSTOMER {\n        string name\n        string email\n    }\n    style CUSTOMER fill:#604080,color:#FFFFFF\n";
  const { svg } = await behaviourRenderErMermaid.render(
    "behaviour-render-er-0",
    source,
  );
  const host = behaviourRenderErWindow.document.createElement("div");
  host.innerHTML = svg;
  const rows = [
    ...host.querySelectorAll(".row-rect-odd path, .row-rect-even path"),
  ].filter((path) => path.getAttribute("fill") !== "none");
  assert.equal(rows.length, 2, "CUSTOMER has two attribute rows");
  for (const row of rows) {
    const painted =
      row.getAttribute("fill") === "#604080" ||
      /fill:\s*#604080/.test(row.getAttribute("style") ?? "");
    assert.ok(
      painted,
      `an attribute row lost the explicit fill: ${row.outerHTML.slice(0, 160)}`,
    );
  }
});
