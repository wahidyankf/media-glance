import test, { after, before } from "node:test";
import { chromium } from "@playwright/test";
import { media } from "../browser/behaviour-media-journeys.mjs";

let browser;
before(async () => {
  browser = await chromium.launch({ headless: true });
});
after(async () => {
  await browser.close();
});

async function inPage(journey) {
  const context = await browser.newContext();
  try {
    await journey(await context.newPage());
  } finally {
    await context.close();
  }
}

// @scenario specs/behaviours/media-viewer.feature: An image file is shown as an image
test("An image file is shown as an image", () => inPage(media.images));

// @scenario specs/behaviours/media-viewer.feature: A PDF file is shown in an embedded frame titled with its name
test("A PDF file is shown in an embedded frame titled with its name", () =>
  inPage(media.pdfFrame));

// @scenario specs/behaviours/media-viewer.feature: Audio and video files get the browser player controls
test("Audio and video files get the browser player controls", () =>
  inPage(media.players));

// @scenario specs/behaviours/media-viewer.feature: Each image keeps its own zoom, pan and expanded state
test("Each image keeps its own zoom, pan and expanded state", () =>
  inPage(media.ownZoom));

// @scenario specs/behaviours/media-viewer.feature: Each zoom step multiplies the image size by 1.25
test("Each zoom step multiplies the image size by 1.25", () =>
  inPage(media.zoomStep));

// @scenario specs/behaviours/media-viewer.feature: Zoom stops at 25 percent and 800 percent of fit
test("Zoom stops at 25 percent and 800 percent of fit", () =>
  inPage(media.zoomStops));

// @scenario specs/behaviours/media-viewer.feature: The zoom readout shows the size as a percent of fit
test("The zoom readout shows the size as a percent of fit", () =>
  inPage(media.readout));

// @scenario specs/behaviours/media-viewer.feature: The zoom button for a direction is disabled at its limit
test("The zoom button for a direction is disabled at its limit", () =>
  inPage(media.limitButtons));

// @scenario specs/behaviours/media-viewer.feature: Fit resets the zoom and the scroll position
test("Fit resets the zoom and the scroll position", () =>
  inPage(media.fitResets));

// @scenario specs/behaviours/media-viewer.feature: Fit never enlarges an image past its natural size
test("Fit never enlarges an image past its natural size", () =>
  inPage(media.fitNoEnlarge));

// @scenario specs/behaviours/media-viewer.feature: Expand opens the image in a modal view
test("Expand opens the image in a modal view", () => inPage(media.expand));

// @scenario specs/behaviours/media-viewer.feature: Escape or the Close button returns the image to the document and restores focus
test("Escape or the Close button returns the image to the document and restores focus", () =>
  inPage(media.escapeOrClose));

// @scenario specs/behaviours/media-viewer.feature: Zoom and expanded state survive a refresh of the same file
test("Zoom and expanded state survive a refresh of the same file", () =>
  inPage(media.refresh));

// @scenario specs/behaviours/media-viewer.feature: An unsupported or binary file offers only a download
test("An unsupported or binary file offers only a download", () =>
  inPage(media.downloadOnly));

// @scenario specs/behaviours/media-viewer.feature: A media file keeps a Download file link beside its player
test("A media file keeps a Download file link beside its player", () =>
  inPage(media.downloadLink));
