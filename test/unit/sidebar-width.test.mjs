import assert from "node:assert/strict";
import test from "node:test";
import { clampWidth, nextWidth, parseSavedWidth, SIDEBAR_WIDTH_KEY, widthLimits } from "#web/sidebar-width.js";

const standardViewport = 1024;

await test("sidebar width storage key is the documented media-glance key", () => {
  assert.equal(SIDEBAR_WIDTH_KEY, "media-glance.sidebar-width");
});

await test("sidebar width limits span 11rem to the smaller of 40rem and 60 percent of the viewport, defaulting to 17rem", () => {
  /** @type {{viewport: number, rootPx?: number, expected: {fallback: number, max: number, min: number}}[]} */
  const cases = [
    { expected: { fallback: 272, max: 614, min: 176 }, viewport: 1024 },
    { expected: { fallback: 272, max: 640, min: 176 }, viewport: 1600 },
    { expected: { fallback: 340, max: 600, min: 220 }, rootPx: 20, viewport: 1000 },
    { expected: { fallback: 272, max: 176, min: 176 }, viewport: 200 },
  ];
  for (const item of cases) {
    assert.deepEqual(widthLimits(item.viewport, item.rootPx), item.expected);
  }
});

await test("clamping keeps a width inside the limits and rounds it to whole pixels", () => {
  const limits = widthLimits(standardViewport);
  const cases = [
    { expected: 176, width: 100 },
    { expected: 614, width: 900 },
    { expected: 300, width: 300.4 },
    { expected: 301, width: 300.6 },
  ];
  for (const item of cases) {
    assert.equal(clampWidth(item.width, limits), item.expected);
  }
});

await test("a saved width is restored when numeric, clamped when out of range, and ignored when not numeric", () => {
  const limits = widthLimits(standardViewport);
  const cases = [
    { expected: null, raw: null },
    { expected: null, raw: "" },
    { expected: null, raw: "wide" },
    { expected: null, raw: "1e3" },
    { expected: 300, raw: "300" },
    { expected: 250, raw: "250.4" },
    { expected: 614, raw: "9999" },
    { expected: 176, raw: "-5" },
  ];
  for (const item of cases) {
    assert.equal(parseSavedWidth(item.raw, limits), item.expected);
  }
});

await test("keyboard keys step the width by 16px, by 64px with Shift, and jump to the limits on Home and End", () => {
  const limits = widthLimits(standardViewport);
  const cases = [
    { current: 272, expected: 288, key: "ArrowRight", shift: false },
    { current: 272, expected: 256, key: "ArrowLeft", shift: false },
    { current: 272, expected: 336, key: "ArrowRight", shift: true },
    { current: 272, expected: 208, key: "ArrowLeft", shift: true },
    { current: 180, expected: 176, key: "ArrowLeft", shift: true },
    { current: 600, expected: 614, key: "ArrowRight", shift: true },
    { current: 272, expected: 176, key: "Home", shift: false },
    { current: 272, expected: 614, key: "End", shift: false },
    { current: 272, expected: null, key: "a", shift: false },
    { current: 272, expected: null, key: "constructor", shift: false },
  ];
  for (const item of cases) {
    assert.equal(nextWidth(item.current, item.key, item.shift, limits), item.expected);
  }
});
