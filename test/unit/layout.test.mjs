import assert from "node:assert/strict";
import test from "node:test";
import { mediaLayout } from "#web/media.js";

const doubleZoom = 2;
const tripleZoom = 3;

await test("fit shrinks a large diagram to the viewport, preserving its aspect ratio", () => {
  assert.deepEqual(mediaLayout({ height: 1200, width: 2400 }, { height: 400, width: 600 }, 1), {
    height: 300,
    width: 600,
  });
});

await test("media zoom expands real dimensions beyond the fitted viewport", () => {
  assert.deepEqual(mediaLayout({ height: 1200, width: 2400 }, { height: 400, width: 600 }, tripleZoom), {
    height: 900,
    width: 1800,
  });
});

await test("fit keeps small images sharp and fits tall diagrams by height", () => {
  assert.deepEqual(mediaLayout({ height: 50, width: 100 }, { height: 400, width: 600 }, 1), {
    height: 50,
    width: 100,
  });
  assert.deepEqual(mediaLayout({ height: 1600, width: 400 }, { height: 400, width: 600 }, 1), {
    height: 400,
    width: 100,
  });
});

await test("expanded and narrow views independently fit the same media and retain requested zoom", () => {
  const intrinsic = { height: 1200, width: 2400 };
  assert.deepEqual(mediaLayout(intrinsic, { height: 700, width: 1200 }, doubleZoom), {
    height: 1200,
    width: 2400,
  });
  assert.deepEqual(mediaLayout(intrinsic, { height: 400, width: 200 }, doubleZoom), {
    height: 200,
    width: 400,
  });
});
