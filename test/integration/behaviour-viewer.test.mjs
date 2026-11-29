import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { createFixture } from "../browser/process.mjs";

// @scenario specs/behaviours/viewer-shell.feature: The viewer loads its four font families from its own address
test("behaviour viewer shell: the viewer serves each font face its stylesheet names from its own origin", async () => {
  const fixture = createFixture(resolve("build/media-glance"));
  try {
    const ready = await fixture.ready;
    const info = await (await fetch(new URL("info", ready.fixtureUrl))).json();
    const viewer = new URL(info.viewerUrl);
    const page = await (await fetch(viewer)).text();
    assert.match(page, /<link rel="stylesheet" href="style\.css" \/>/);
    const stylesheet = new URL("style.css", viewer);
    const css = await (await fetch(stylesheet)).text();
    const faces = [
      ...css.matchAll(/font-family:\s*"([^"]+)";\s*src:\s*url\("([^"]+)"\)/g),
    ].map((match) => ({
      family: match[1],
      url: new URL(match[2], stylesheet),
    }));
    assert.deepEqual(
      [...new Set(faces.map((face) => face.family))].sort(),
      [
        "Source Code Pro",
        "Source Sans 3",
        "Source Serif 4",
        "STIX Two Math",
      ].sort(),
    );
    for (const face of faces) {
      assert.equal(face.url.origin, viewer.origin, face.url.href);
      const response = await fetch(face.url);
      assert.equal(response.status, 200, face.url.href);
      assert.ok((await response.arrayBuffer()).byteLength > 0, face.url.href);
    }
  } finally {
    const stopped = await fixture.stop();
    assert.equal(stopped.code, 0, stopped.stderr);
  }
});
