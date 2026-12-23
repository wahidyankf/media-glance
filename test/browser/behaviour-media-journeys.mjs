// Browser journeys for the media viewer scenarios. Each journey starts its own viewer over a synthetic workspace.
import assert from "node:assert/strict";
import { binaryBytes, openBehaviourFile, pdfBytes, pngBytes, withBehaviourViewer } from "./behaviour-viewer.mjs";
import { inOrder } from "./in-order.mjs";

/** @import { Page } from "@playwright/test" */

const PHOTO_WIDTH_PX = 64;
const PHOTO_HEIGHT_PX = 48;

const PHOTO_RED = 35;
const PHOTO_GREEN = 112;
const PHOTO_BLUE = 187;
const FIRST_GALLERY_RED = 200;
const FIRST_GALLERY_GREEN = 90;
const FIRST_GALLERY_BLUE = 30;
const SECOND_GALLERY_RED = 30;
const SECOND_GALLERY_GREEN = 160;
const SECOND_GALLERY_BLUE = 90;
const REPLACEMENT_RED = 200;
const REPLACEMENT_GREEN = 40;
const REPLACEMENT_BLUE = 40;
/** @type {[number, number, number]} */
const PHOTO_RGB = [PHOTO_RED, PHOTO_GREEN, PHOTO_BLUE];
const IMAGE_WIDTH_PX = 400;
const IMAGE_HEIGHT_PX = 300;
/** @type {[number, number, number]} */
const INITIAL_IMAGE_RGB = [PHOTO_RED, PHOTO_GREEN, PHOTO_BLUE];
/** @type {[number, number, number]} */
const FIRST_GALLERY_RGB = [FIRST_GALLERY_RED, FIRST_GALLERY_GREEN, FIRST_GALLERY_BLUE];
/** @type {[number, number, number]} */
const SECOND_GALLERY_RGB = [SECOND_GALLERY_RED, SECOND_GALLERY_GREEN, SECOND_GALLERY_BLUE];
/** @type {[number, number, number]} */
const REPLACEMENT_IMAGE_RGB = [REPLACEMENT_RED, REPLACEMENT_GREEN, REPLACEMENT_BLUE];
const ZOOM_STOP_CLICKS = 10;
const DISABLE_OUT_CLICKS = 10;
const DISABLE_IN_CLICKS = 20;
const FIT_SETUP_CLICKS = 6;

const mediaFiles = {
  "archive.zip": binaryBytes,
  "clip.mp3": "ID3 synthetic audio fixture\n",
  "clip.mp4": "synthetic video fixture\n",
  "data.bin": binaryBytes,
  "diagram.svg":
    '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90" viewBox="0 0 160 90"><rect width="160" height="90" fill="#668822"/></svg>\n',
  "first.png": pngBytes(IMAGE_WIDTH_PX, IMAGE_HEIGHT_PX, FIRST_GALLERY_RGB),
  "gallery.md": "# Gallery\n\n![first.png](first.png)\n\n![second.png](second.png)\n",
  "image.png": pngBytes(IMAGE_WIDTH_PX, IMAGE_HEIGHT_PX, INITIAL_IMAGE_RGB),
  "photo.png": pngBytes(PHOTO_WIDTH_PX, PHOTO_HEIGHT_PX, PHOTO_RGB),
  "report.pdf": pdfBytes,
  "second.png": pngBytes(IMAGE_WIDTH_PX, IMAGE_HEIGHT_PX, SECOND_GALLERY_RGB),
};

/**
 * @param {Page} page
 * @param {number} index
 * @returns {Promise<string | null>} The current zoom label.
 */
const zoomReadout = (page, index = 0) => page.locator(".media-viewer").nth(index).locator("output").textContent();

/**
 * @param {Page} page
 * @param {string} label
 * @param {number} times
 */
async function clickUntilLimit(page, label, times) {
  // A disabled button ignores the click, as it does for a person, so the loop may pass the limit safely.
  await page.evaluate(
    ({ name, count }) => {
      const button = document.querySelector(`[aria-label="${name}"]`);
      if (!(button instanceof HTMLButtonElement)) {
        throw new TypeError("Expected media control button");
      }
      for (let press = 0; press < count; press += 1) {
        button.click();
      }
    },
    { count: times, name: label }
  );
}

/**
 * @param {Page} page
 * @param {string} name
 * @returns {Promise<{width: string, height: string}>} The rendered image dimensions.
 */
async function imageSize(page, name) {
  return page.locator(`img[alt="${name}"]`).evaluate((image) => ({
    height: image.style.height,
    width: image.style.width,
  }));
}

/**
 * @param {(viewer: import("./behaviour-viewer.mjs").BehaviourViewer) => Promise<void>} journey
 * @returns {Promise<void>} The media journey.
 */
async function withMedia(journey) {
  return withBehaviourViewer({ files: mediaFiles, initial: "image.png" }, journey);
}

/** @satisfies {Record<string, (page: Page) => Promise<void>>} */
export const media = {
  // MG-MEDIA-11: a media file keeps a Download file link beside its player.
  async downloadLink(page) {
    await withMedia(async (viewer) => {
      await openBehaviourFile(page, viewer, "clip.mp4");
      await page.locator("video").waitFor();
      const beside = await page.evaluate(() => {
        const player = document.querySelector("video");
        const link = [...document.querySelectorAll("a")].find((anchor) => anchor.textContent === "Download file");
        // The mask sums distinct relation bits; the following bit is set when its quotient is odd.
        const pair = 2;
        return Boolean(
          player &&
          link &&
          Math.floor(player.compareDocumentPosition(link) / Node.DOCUMENT_POSITION_FOLLOWING) % pair === 1
        );
      });
      assert.equal(beside, true);
    });
  },

  // MG-MEDIA-10: unsupported and binary files offer only a download.
  async downloadOnly(page) {
    await withMedia(async (viewer) => {
      await inOrder(["data.bin", "archive.zip"], async (name) => {
        await openBehaviourFile(page, viewer, name);
        await page.getByText("This file is available to download.").waitFor();
        assert.equal(await page.locator("img, iframe, audio, video").count(), 0, name);
      });
    });
  },

  // MG-MEDIA-08: Escape or the Close button returns the image to the document and restores focus.
  async escapeOrClose(page) {
    await withMedia(async (viewer) => {
      await openBehaviourFile(page, viewer, "image.png");
      await page.locator('img[alt="image.png"]').waitFor();
      await inOrder(["Escape", "Close"], async (action) => {
        await page.getByRole("button", { name: "Expand image.png" }).click();
        await page.locator(".media-dialog[open]").waitFor();
        await (action === "Escape"
          ? page.keyboard.press("Escape")
          : page.getByRole("button", { name: "Close expanded view" }).click());
        await page.locator(".media-dialog").waitFor({ state: "detached" });
        assert.equal(await page.locator("#panel .media-viewer").count(), 1, action);
        assert.equal(
          await page.evaluate(() => document.activeElement?.getAttribute("aria-label")),
          "Expand image.png",
          action
        );
      });
    });
  },

  // MG-MEDIA-08: Expand opens the image in a modal view whose button then reads Close.
  async expand(page) {
    await withMedia(async (viewer) => {
      await openBehaviourFile(page, viewer, "image.png");
      await page.locator('img[alt="image.png"]').waitFor();
      await page.getByRole("button", { name: "Expand image.png" }).click();
      await page.locator(".media-dialog[open]").waitFor();
      assert.equal(await page.getByRole("button", { name: "Close expanded view" }).textContent(), "Close");
    });
  },

  // MG-MEDIA-07: Fit never enlarges an image past its natural size.
  async fitNoEnlarge(page) {
    await withMedia(async (viewer) => {
      await openBehaviourFile(page, viewer, "image.png");
      await page.locator('img[alt="image.png"]').waitFor();
      await page.getByRole("button", { name: "Fit image.png" }).click();
      assert.deepEqual(await imageSize(page, "image.png"), {
        height: "300px",
        width: "400px",
      });
      const box = await page.locator('img[alt="image.png"]').boundingBox();
      assert.ok(box, "Expected image bounds");
      assert.equal(Math.round(box.width), IMAGE_WIDTH_PX);
    });
  },

  // MG-MEDIA-07: Fit resets the zoom and the scroll position to the top left corner.
  async fitResets(page) {
    await withMedia(async (viewer) => {
      await openBehaviourFile(page, viewer, "image.png");
      await page.locator('img[alt="image.png"]').waitFor();
      await clickUntilLimit(page, "Zoom in image.png", FIT_SETUP_CLICKS);
      const viewport = page.locator(".media-viewport").first();
      const scrolled = await viewport.evaluate((element) => {
        element.scrollTop = 40;
        element.scrollLeft = 30;
        return element.scrollTop > 0 && element.scrollLeft > 0;
      });
      assert.equal(scrolled, true, "the zoomed image scrolls before Fit");
      await page.getByRole("button", { name: "Fit image.png" }).click();
      assert.equal(await zoomReadout(page), "100%");
      assert.deepEqual(
        await viewport.evaluate((element) => ({
          left: element.scrollLeft,
          top: element.scrollTop,
        })),
        { left: 0, top: 0 }
      );
    });
  },

  // MG-MEDIA-01: image files, SVG included, are shown as decoded images named after the file.
  async images(page) {
    await withMedia(async (viewer) => {
      await inOrder(["photo.png", "diagram.svg"], async (name) => {
        await openBehaviourFile(page, viewer, name);
        const image = page.locator(`img[alt="${name}"]`);
        await image.waitFor();
        assert.ok(
          (await image.evaluate((element) => {
            if (!(element instanceof HTMLImageElement)) {
              throw new TypeError("Expected an image");
            }
            return element.naturalWidth;
          })) > 0,
          name
        );
      });
    });
  },

  // MG-MEDIA-06: the zoom button for a direction is disabled at its limit.
  async limitButtons(page) {
    await withMedia(async (viewer) => {
      await openBehaviourFile(page, viewer, "image.png");
      await page.locator('img[alt="image.png"]').waitFor();
      await clickUntilLimit(page, "Zoom out image.png", DISABLE_OUT_CLICKS);
      assert.equal(await page.getByRole("button", { name: "Zoom out image.png" }).isDisabled(), true);
      assert.equal(await page.getByRole("button", { name: "Zoom in image.png" }).isDisabled(), false);
      await openBehaviourFile(page, viewer, "image.png");
      await page.locator('img[alt="image.png"]').waitFor();
      await clickUntilLimit(page, "Zoom in image.png", DISABLE_IN_CLICKS);
      assert.equal(await page.getByRole("button", { name: "Zoom in image.png" }).isDisabled(), true);
      assert.equal(await page.getByRole("button", { name: "Zoom out image.png" }).isDisabled(), false);
    });
  },

  // MG-MEDIA-04: each image in a document keeps its own zoom.
  async ownZoom(page) {
    await withMedia(async (viewer) => {
      await openBehaviourFile(page, viewer, "gallery.md");
      await page.locator(".media-viewer").nth(1).waitFor();
      await page.getByRole("button", { name: "Zoom in first.png" }).click();
      assert.equal(await zoomReadout(page, 0), "125%");
      assert.equal(await zoomReadout(page, 1), "100%");
    });
  },

  // MG-MEDIA-02: a PDF is shown in an embedded frame titled with its name.
  async pdfFrame(page) {
    await withMedia(async (viewer) => {
      await openBehaviourFile(page, viewer, "report.pdf");
      await page.locator('iframe[title="report.pdf"]').waitFor();
    });
  },

  // MG-MEDIA-03: audio and video files get the browser's own player controls.
  async players(page) {
    await withMedia(async (viewer) => {
      await openBehaviourFile(page, viewer, "clip.mp3");
      await page.locator("audio[controls]").waitFor();
      await openBehaviourFile(page, viewer, "clip.mp4");
      await page.locator("video[controls]").waitFor();
    });
  },

  // MG-MEDIA-06: the readout shows the size as a percent of fit, starting at 100 percent.
  async readout(page) {
    await withMedia(async (viewer) => {
      await openBehaviourFile(page, viewer, "image.png");
      await page.locator('img[alt="image.png"]').waitFor();
      assert.equal(await zoomReadout(page), "100%");
      await page.getByRole("button", { name: "Zoom in image.png" }).click();
      assert.equal(await zoomReadout(page), "125%");
    });
  },

  // MG-MEDIA-09: zoom and the expanded view survive a refresh after the file is saved again.
  async refresh(page) {
    await withMedia(async (viewer) => {
      await openBehaviourFile(page, viewer, "image.png");
      await page.locator('img[alt="image.png"]').waitFor();
      await page.getByRole("button", { name: "Zoom in image.png" }).click();
      await page.getByRole("button", { name: "Expand image.png" }).click();
      await page.locator(".media-dialog[open]").waitFor();
      const before = await page.locator('img[alt="image.png"]').getAttribute("src");
      await viewer.write("image.png", pngBytes(IMAGE_WIDTH_PX, IMAGE_HEIGHT_PX, REPLACEMENT_IMAGE_RGB));
      await page.waitForFunction(
        (previous) => document.querySelector('img[alt="image.png"]')?.getAttribute("src") !== previous,
        before
      );
      await page.locator(".media-dialog[open]").waitFor();
      assert.equal(await page.locator(".media-dialog output").textContent(), "125%");
    });
  },

  // MG-MEDIA-05: one zoom step draws a 400 by 300 image at 500 by 375 pixels.
  async zoomStep(page) {
    await withMedia(async (viewer) => {
      await openBehaviourFile(page, viewer, "image.png");
      await page.locator('img[alt="image.png"]').waitFor();
      await page.getByRole("button", { name: "Zoom in image.png" }).click();
      assert.deepEqual(await imageSize(page, "image.png"), {
        height: "375px",
        width: "500px",
      });
    });
  },

  // MG-MEDIA-05: zoom stops at 800 percent after ten zoom-ins and at 25 percent after ten zoom-outs.
  async zoomStops(page) {
    await withMedia(async (viewer) => {
      await openBehaviourFile(page, viewer, "image.png");
      await page.locator('img[alt="image.png"]').waitFor();
      await clickUntilLimit(page, "Zoom in image.png", ZOOM_STOP_CLICKS);
      assert.equal(await zoomReadout(page), "800%");
      await openBehaviourFile(page, viewer, "image.png");
      await page.locator('img[alt="image.png"]').waitFor();
      await clickUntilLimit(page, "Zoom out image.png", ZOOM_STOP_CLICKS);
      assert.equal(await zoomReadout(page), "25%");
    });
  },
};
