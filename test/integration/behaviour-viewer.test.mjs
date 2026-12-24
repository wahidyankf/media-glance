import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { createFixture } from "#test/browser/process.mjs";

const HTTP_OK = 200;
/**
 * @param {string} a - First string.
 * @param {string} b - Second string.
 * @returns {number} Lexical order.
 */
const compare = (a, b) => (a < b ? -1 : Number(a > b));

// @scenario specs/behaviours/viewer-shell.feature: The viewer loads its four font families from its own address
await test("behaviour viewer shell: the viewer serves each font face its stylesheet names from its own origin", async () => {
  const fixture = createFixture(path.resolve("build/media-glance"));
  try {
    const ready = await fixture.ready;
    const infoResponse = await fetch(new URL("info", ready.fixtureUrl));
    /** @type {unknown} */
    const info = await infoResponse.json();
    assert.ok(info && typeof info === "object" && "viewerUrl" in info && typeof info.viewerUrl === "string");
    const viewer = new URL(info.viewerUrl);
    const pageResponse = await fetch(viewer);
    const page = await pageResponse.text();
    assert.match(page, /<link rel="stylesheet" href="style\.css" \/>/u);
    const stylesheet = new URL("style.css", viewer);
    const stylesheetResponse = await fetch(stylesheet);
    const css = await stylesheetResponse.text();
    const faces = [...css.matchAll(/font-family:\s*"(?<family>[^"]+)";\s*src:\s*url\("(?<url>[^"]+)"\)/gu)].map(
      (match) => {
        const family = match.groups?.family;
        const url = match.groups?.url;
        assert.ok(family && url);
        return { family, url: new URL(url, stylesheet) };
      }
    );
    assert.deepEqual(
      [...new Set(faces.map((face) => face.family))].toSorted(compare),
      ["Source Code Pro", "Source Sans 3", "Source Serif 4", "STIX Two Math"].toSorted(compare)
    );
    await Promise.all(
      faces.map(async (face) => {
        assert.equal(face.url.origin, viewer.origin, face.url.href);
        const response = await fetch(face.url);
        assert.equal(response.status, HTTP_OK, face.url.href);
        const contents = await response.arrayBuffer();
        assert.ok(contents.byteLength > 0, face.url.href);
      })
    );
  } finally {
    const stopped = await fixture.stop();
    assert.equal(stopped.code, 0, stopped.stderr);
  }
});
