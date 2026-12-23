import assert from "node:assert/strict";
import test from "node:test";
import { mediaViewers } from "#web/media.js";
import { behaviourViewer, boot, mediaFixture, settle, setViewport, standaloneFile } from "./behaviour-viewer-dom.mjs";

const CROSS_LIMIT_PRESSES = 20;
const LARGE_MEDIA_VIEWPORT_SIZE = 3000;
const LOADED_MEDIA_ITEMS = 2;
const MEDIA_VIEWPORT_SIZE = 1000;
const ZOOM_LIMIT_PRESSES = 10;
const ZOOM_PRESSES_BEFORE_FIT = 3;

/**
 * @param {ReturnType<typeof behaviourViewer>} f
 * @param {string} label
 * @returns {HTMLButtonElement} The requested media control.
 */
const behaviourMediaButton = (f, label) => {
  const button = f.w.document.querySelector(`[aria-label="${label}"]`);
  assert.ok(button instanceof f.w.HTMLButtonElement, `Expected media control: ${label}`);
  return button;
};
/**
 * @param {ReturnType<typeof behaviourViewer>} f
 * @returns {string | null} The media zoom label.
 */
const behaviourMediaReadout = (f) => {
  const output = f.w.document.querySelector("output");
  assert.ok(output, "Expected media zoom output");
  return output.textContent;
};
/**
 * @param {ReturnType<typeof behaviourViewer>} f
 * @returns {HTMLElement} The media panel.
 */
const behaviourMediaPanel = (f) => {
  const panel = f.w.document.querySelector("#panel");
  assert.ok(panel instanceof f.w.HTMLElement, "Expected media panel");
  return panel;
};

/**
 * @param {string} name
 * @param {string} kind
 * @param {Record<string, ReturnType<typeof import("./behaviour-viewer-dom.mjs").markdownFile>>} files
 * @returns {Promise<{app: Awaited<ReturnType<typeof boot>>, f: ReturnType<typeof behaviourViewer>}>} The opened fixture and application.
 */
async function behaviourMediaOpen(name, kind, files = {}) {
  const f = behaviourViewer(
    { [name]: standaloneFile(name, kind), ...files },
    { url: `http://127.0.0.1:57300/v/token/?file=${name}` }
  );
  const app = await boot(f.w);
  return { app, f };
}

// @scenario specs/behaviours/media-viewer.feature: An image file is shown as an image
void test(
  "Image files, SVG included, are shown as images named after the file",
  { concurrency: false },
  async (context) => {
    await Promise.all(
      ["photo.png", "diagram.svg"].map((name) =>
        context.test(name, async () => {
          const { f, app } = await behaviourMediaOpen(name, "image");
          const title = f.w.document.querySelector(".file-title");
          assert.ok(title, "Expected a file title");
          assert.equal(title.textContent, name);
          const image = f.w.document.querySelector("img");
          assert.ok(image, "Expected an image");
          assert.equal(image.alt, name);
          const src = image.getAttribute("src");
          assert.ok(src, "Expected an image source");
          assert.match(src, new RegExp(`api/raw\\?path=${name}&revision=`, "u"));
          app.dispose();
          f.close();
        })
      )
    );
  }
);

// @scenario specs/behaviours/media-viewer.feature: A PDF file is shown in an embedded frame titled with its name
void test("A PDF file is shown in an embedded frame titled with the file name", async () => {
  const { f, app } = await behaviourMediaOpen("report.pdf", "pdf");
  const frame = f.w.document.querySelector("iframe");
  assert.ok(frame, "Expected a PDF frame");
  assert.equal(frame.title, "report.pdf");
  const src = frame.getAttribute("src");
  assert.ok(src, "Expected a PDF source");
  assert.match(src, /api\/raw\?path=report\.pdf/u);
  app.dispose();
  f.close();
});

// @scenario specs/behaviours/media-viewer.feature: Audio and video files get the browser player controls
void test("Audio and video files get the browser's own player controls", { concurrency: false }, async (context) => {
  /** @type {Array<[string, "audio" | "video"]>} */
  const players = [
    ["clip.mp3", "audio"],
    ["clip.mp4", "video"],
  ];
  await Promise.all(
    players.map(([name, tag]) =>
      context.test(`${name} uses ${tag} controls`, async () => {
        const { f, app } = await behaviourMediaOpen(name, tag);
        const player = f.w.document.querySelector(tag);
        assert.ok(player, "Expected a media player");
        assert.equal(player.controls, true, name);
        assert.equal(f.w.document.querySelector("iframe"), null);
        app.dispose();
        f.close();
      })
    )
  );
});

// @scenario specs/behaviours/media-viewer.feature: Each image keeps its own zoom, pan and expanded state
void test("Zooming one image leaves the other image at 100 percent of fit", () => {
  const f = behaviourViewer({});
  setViewport(f.w, MEDIA_VIEWPORT_SIZE, MEDIA_VIEWPORT_SIZE);
  const first = f.w.document.createElement("img");
  const second = f.w.document.createElement("img");
  /** @type {Array<[HTMLImageElement, string]>} */
  const images = [
    [first, "first"],
    [second, "second"],
  ];
  for (const [image, alt] of images) {
    image.src = `api/raw?path=${alt}.png`;
    image.alt = alt;
    Object.defineProperties(image, {
      complete: { value: true },
      naturalHeight: { value: 300 },
      naturalWidth: { value: 400 },
    });
    behaviourMediaPanel(f).append(image);
  }
  const state = { expanded: null, items: new Map() };
  const viewers = mediaViewers(state, f.w);
  viewers.image(first);
  viewers.image(second);
  behaviourMediaButton(f, "Zoom in first").click();
  const readouts = [...f.w.document.querySelectorAll("output")].map((output) => output.textContent);
  assert.deepEqual(readouts, ["125%", "100%"]);
  assert.equal(state.items.size, LOADED_MEDIA_ITEMS);
  f.close();
});

// @scenario specs/behaviours/media-viewer.feature: Each zoom step multiplies the image size by 1.25
void test("One zoom step draws a 400 by 300 image at 500 by 375 pixels", () => {
  const f = mediaFixture();
  const viewers = mediaViewers({ expanded: null, items: new Map() }, f.w);
  viewers.image(f.image);
  behaviourMediaButton(f, "Zoom in Example").click();
  assert.equal(f.image.style.width, "500px");
  assert.equal(f.image.style.height, "375px");
  f.close();
});

// @scenario specs/behaviours/media-viewer.feature: Zoom stops at 25 percent and 800 percent of fit
void test("Zoom stops at 800 percent after ten zoom-ins and at 25 percent after ten zoom-outs", () => {
  /** @type {Array<[string, number, string]>} */
  const zoomCases = [
    ["Zoom in Example", ZOOM_LIMIT_PRESSES, "800%"],
    ["Zoom out Example", ZOOM_LIMIT_PRESSES, "25%"],
  ];
  for (const [label, times, readout] of zoomCases) {
    const f = mediaFixture();
    mediaViewers({ expanded: null, items: new Map() }, f.w).image(f.image);
    for (let press = 0; press < times; press += 1) {
      behaviourMediaButton(f, label).click();
    }
    assert.equal(behaviourMediaReadout(f), readout, label);
    f.close();
  }
});

// @scenario specs/behaviours/media-viewer.feature: The zoom readout shows the size as a percent of fit
void test("The zoom readout starts at 100 percent and shows 125 percent after one zoom-in", () => {
  const f = mediaFixture();
  mediaViewers({ expanded: null, items: new Map() }, f.w).image(f.image);
  assert.equal(behaviourMediaReadout(f), "100%");
  behaviourMediaButton(f, "Zoom in Example").click();
  assert.equal(behaviourMediaReadout(f), "125%");
  f.close();
});

// @scenario specs/behaviours/media-viewer.feature: The zoom button for a direction is disabled at its limit
void test("The zoom-out button is disabled at 25 percent and the zoom-in button at 800 percent", () => {
  const f = mediaFixture();
  mediaViewers({ expanded: null, items: new Map() }, f.w).image(f.image);
  for (let press = 0; press < ZOOM_LIMIT_PRESSES; press += 1) {
    behaviourMediaButton(f, "Zoom out Example").click();
  }
  assert.equal(behaviourMediaButton(f, "Zoom out Example").disabled, true);
  assert.equal(behaviourMediaButton(f, "Zoom in Example").disabled, false);
  for (let press = 0; press < CROSS_LIMIT_PRESSES; press += 1) {
    behaviourMediaButton(f, "Zoom in Example").click();
  }
  assert.equal(behaviourMediaButton(f, "Zoom in Example").disabled, true);
  assert.equal(behaviourMediaButton(f, "Zoom out Example").disabled, false);
  f.close();
});

// @scenario specs/behaviours/media-viewer.feature: Fit resets the zoom and the scroll position
void test("Fit resets the zoom to 100 percent and the scroll to the top left corner", () => {
  const f = mediaFixture();
  mediaViewers({ expanded: null, items: new Map() }, f.w).image(f.image);
  for (let press = 0; press < ZOOM_PRESSES_BEFORE_FIT; press += 1) {
    behaviourMediaButton(f, "Zoom in Example").click();
  }
  const viewport = f.w.document.querySelector(".media-viewport");
  assert.ok(viewport, "Expected media viewport");
  viewport.scrollLeft = 120;
  viewport.scrollTop = 40;
  viewport.dispatchEvent(new f.w.Event("scroll"));
  assert.equal(behaviourMediaReadout(f), "195%");
  behaviourMediaButton(f, "Fit Example").click();
  assert.equal(behaviourMediaReadout(f), "100%");
  assert.equal(viewport.scrollLeft, 0);
  assert.equal(viewport.scrollTop, 0);
  f.close();
});

// @scenario specs/behaviours/media-viewer.feature: Fit never enlarges an image past its natural size
void test("Fit draws a 400 by 300 image at 400 by 300 pixels in a much larger window", () => {
  const f = mediaFixture();
  setViewport(f.w, LARGE_MEDIA_VIEWPORT_SIZE, LARGE_MEDIA_VIEWPORT_SIZE);
  mediaViewers({ expanded: null, items: new Map() }, f.w).image(f.image);
  behaviourMediaButton(f, "Fit Example").click();
  assert.equal(f.image.style.width, "400px");
  assert.equal(f.image.style.height, "300px");
  f.close();
});

// @scenario specs/behaviours/media-viewer.feature: Expand opens the image in a modal view
void test("Expand shows the image in a modal view whose button reads Close", () => {
  const f = mediaFixture();
  mediaViewers({ expanded: null, items: new Map() }, f.w).image(f.image);
  behaviourMediaButton(f, "Expand Example").click();
  const dialog = f.w.document.querySelector(".media-dialog");
  assert.ok(dialog instanceof f.w.HTMLDialogElement, "Expected expanded media dialog");
  assert.equal(dialog.open, true);
  assert.ok(dialog.contains(f.image));
  const expand = behaviourMediaButton(f, "Close expanded view");
  assert.equal(expand.textContent, "Close");
  f.close();
});

// @scenario specs/behaviours/media-viewer.feature: Escape or the Close button returns the image to the document and restores focus
void test("Escape or the Close button returns the image to the document and restores focus", () => {
  for (const action of ["Escape", "Close"]) {
    const f = mediaFixture();
    mediaViewers({ expanded: null, items: new Map() }, f.w).image(f.image);
    behaviourMediaButton(f, "Expand Example").click();
    if (action === "Escape") {
      const dialog = f.w.document.querySelector(".media-dialog");
      assert.ok(dialog, "Expected expanded media dialog");
      dialog.dispatchEvent(new f.w.Event("cancel", { cancelable: true }));
    } else {
      behaviourMediaButton(f, "Close expanded view").click();
    }
    assert.equal(f.w.document.querySelector(".media-dialog"), null, action);
    const viewer = behaviourMediaPanel(f).querySelector(".media-viewer");
    assert.ok(viewer, "Expected inline media viewer");
    assert.equal(viewer.classList.contains("is-expanded"), false);
    assert.ok(behaviourMediaPanel(f).contains(f.image), action);
    assert.equal(f.w.document.activeElement, behaviourMediaButton(f, "Expand Example"), action);
    f.close();
  }
});

// @scenario specs/behaviours/media-viewer.feature: Zoom and expanded state survive a refresh of the same file
void test("A refreshed image keeps its zoom and its expanded view", async () => {
  const f = mediaFixture();
  const state = { expanded: null, items: new Map() };
  const viewers = mediaViewers(state, f.w);
  viewers.image(f.image);
  behaviourMediaButton(f, "Zoom in Example").click();
  behaviourMediaButton(f, "Expand Example").click();
  viewers.dispose(true);
  behaviourMediaPanel(f).replaceChildren();
  const refreshed = f.w.document.createElement("img");
  refreshed.src = f.image.src.replace("revision=2", "revision=3");
  refreshed.alt = "Example";
  Object.defineProperties(refreshed, {
    complete: { value: true },
    naturalHeight: { value: 300 },
    naturalWidth: { value: 400 },
  });
  behaviourMediaPanel(f).append(refreshed);
  mediaViewers(state, f.w).image(refreshed);
  await settle();
  assert.equal(behaviourMediaReadout(f), "125%");
  assert.ok(f.w.document.querySelector(".media-dialog"));
  f.close();
});

// @scenario specs/behaviours/media-viewer.feature: An unsupported or binary file offers only a download
void test(
  "Unsupported and binary files say they are available to download",
  { concurrency: false },
  async (context) => {
    await Promise.all(
      ["data.bin", "archive.zip"].map((name) =>
        context.test(name, async () => {
          const { f, app } = await behaviourMediaOpen(name, "download");
          assert.match(behaviourMediaPanel(f).textContent, /This file is available to download\./u);
          assert.equal(f.w.document.querySelector("img, iframe, audio, video"), null);
          app.dispose();
          f.close();
        })
      )
    );
  }
);

// @scenario specs/behaviours/media-viewer.feature: A media file keeps a Download file link beside its player
void test("A video keeps a Download file link after its player", async () => {
  const { f, app } = await behaviourMediaOpen("clip.mp4", "video");
  const player = f.w.document.querySelector("video");
  assert.ok(player, "Expected video player");
  const link = [...f.w.document.querySelectorAll("a")].find((anchor) => anchor.textContent === "Download file");
  assert.ok(link, "a Download file link is offered");
  assert.equal(link.parentElement, player.parentElement);
  const followingBit = f.w.Node.DOCUMENT_POSITION_FOLLOWING;
  const pair = 2;
  assert.ok(Math.floor(player.compareDocumentPosition(link) / followingBit) % pair === 1);
  assert.match(link.href, /download=1$/u);
  app.dispose();
  f.close();
});
