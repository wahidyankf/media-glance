import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { mediaViewers } from "#web/media.js";

class TestResizeObserver {
  /** @type {Set<Element>} */
  observed = new Set();

  disconnect() {
    this.observed.clear();
  }

  /** @param {Element} element */
  observe(element) {
    this.observed.add(element);
  }

  /** @param {Element} element */
  unobserve(element) {
    this.observed.delete(element);
  }
}

await test("media toolbar retains control and readout order", () => {
  const dom = new JSDOM("<main></main>", { url: "http://127.0.0.1/" });
  try {
    const { window } = dom;
    const image = window.document.createElement("img");
    image.alt = "Example";
    image.src = "/example.png";
    window.document.body.append(image);
    const host = {
      AbortController: window.AbortController,
      HTMLImageElement: window.HTMLImageElement,
      ResizeObserver: TestResizeObserver,
      document: window.document,
      innerHeight: window.innerHeight,
      location: window.location,
    };
    const state = { expanded: "missing", items: new Map([["missing", { left: 0, top: 0, zoom: 1 }]]) };
    const viewers = mediaViewers(state, host);
    viewers.image(image);
    const toolbar = window.document.querySelector(".media-toolbar");
    assert.ok(toolbar);
    assert.deepEqual(
      Array.from(toolbar.children, (element) => element.getAttribute("aria-label")),
      ["Zoom out Example", "Zoom relative to fit", "Zoom in Example", "Fit Example", "Expand Example"]
    );
    viewers.complete();
    assert.equal(state.items.has("missing"), false);
    assert.equal(state.expanded, null);
    viewers.dispose();
  } finally {
    dom.window.close();
  }
});

await test("diagrams fit using a viewBox or explicit SVG dimensions", () => {
  const dom = new JSDOM("<main></main>", { url: "http://127.0.0.1/" });
  try {
    const { window } = dom;
    Object.defineProperty(window.HTMLElement.prototype, "clientWidth", { configurable: true, value: 600 });
    const host = {
      AbortController: window.AbortController,
      HTMLImageElement: window.HTMLImageElement,
      ResizeObserver: TestResizeObserver,
      document: window.document,
      innerHeight: window.innerHeight,
      location: window.location,
    };
    const viewers = mediaViewers({ expanded: null, items: new Map() }, host);
    for (const box of [
      { height: 300, width: 400 },
      { height: 0, width: 0 },
    ]) {
      const svg = window.document.createElementNS("http://www.w3.org/2000/svg", "svg");
      Object.defineProperties(svg, {
        height: { value: { baseVal: { value: 300 } } },
        viewBox: { value: { baseVal: box } },
        width: { value: { baseVal: { value: 400 } } },
      });
      window.document.body.append(svg);
      viewers.diagram(svg, 0);
      assert.equal(svg.style.width, "400px");
      assert.equal(svg.style.height, "300px");
    }
    viewers.dispose();
  } finally {
    dom.window.close();
  }
});

await test("an image load after removal does not lay out the disconnected image", () => {
  const dom = new JSDOM("<main></main>", { url: "http://127.0.0.1/" });
  try {
    const { window } = dom;
    const image = window.document.createElement("img");
    image.src = "/pending.png";
    Object.defineProperties(image, {
      complete: { value: false },
      naturalHeight: { value: 300 },
      naturalWidth: { value: 400 },
    });
    window.document.body.append(image);
    const host = {
      AbortController: window.AbortController,
      HTMLImageElement: window.HTMLImageElement,
      ResizeObserver: TestResizeObserver,
      document: window.document,
      innerHeight: window.innerHeight,
      location: window.location,
    };
    const viewers = mediaViewers({ expanded: null, items: new Map() }, host);
    viewers.image(image);
    image.remove();
    image.dispatchEvent(new window.Event("load"));
    assert.equal(image.style.width, "");
    assert.equal(image.style.height, "");
    viewers.dispose();
  } finally {
    dom.window.close();
  }
});
