import { test } from "@playwright/test";
import { media } from "./behaviour-media-journeys.mjs";

// @scenario specs/behaviours/media-viewer.feature: An image file is shown as an image
test("An image file is shown as an image", async ({ page }) => {
  await media.images(page);
});

// @scenario specs/behaviours/media-viewer.feature: A PDF file is shown in an embedded frame titled with its name
test("A PDF file is shown in an embedded frame titled with its name", async ({
  page,
}) => {
  await media.pdfFrame(page);
});

// @scenario specs/behaviours/media-viewer.feature: Audio and video files get the browser player controls
test("Audio and video files get the browser player controls", async ({
  page,
}) => {
  await media.players(page);
});

// @scenario specs/behaviours/media-viewer.feature: Each image keeps its own zoom, pan and expanded state
test("Each image keeps its own zoom, pan and expanded state", async ({
  page,
}) => {
  await media.ownZoom(page);
});

// @scenario specs/behaviours/media-viewer.feature: Each zoom step multiplies the image size by 1.25
test("Each zoom step multiplies the image size by 1.25", async ({ page }) => {
  await media.zoomStep(page);
});

// @scenario specs/behaviours/media-viewer.feature: Zoom stops at 25 percent and 800 percent of fit
test("Zoom stops at 25 percent and 800 percent of fit", async ({ page }) => {
  await media.zoomStops(page);
});

// @scenario specs/behaviours/media-viewer.feature: The zoom readout shows the size as a percent of fit
test("The zoom readout shows the size as a percent of fit", async ({
  page,
}) => {
  await media.readout(page);
});

// @scenario specs/behaviours/media-viewer.feature: The zoom button for a direction is disabled at its limit
test("The zoom button for a direction is disabled at its limit", async ({
  page,
}) => {
  await media.limitButtons(page);
});

// @scenario specs/behaviours/media-viewer.feature: Fit resets the zoom and the scroll position
test("Fit resets the zoom and the scroll position", async ({ page }) => {
  await media.fitResets(page);
});

// @scenario specs/behaviours/media-viewer.feature: Fit never enlarges an image past its natural size
test("Fit never enlarges an image past its natural size", async ({ page }) => {
  await media.fitNoEnlarge(page);
});

// @scenario specs/behaviours/media-viewer.feature: Expand opens the image in a modal view
test("Expand opens the image in a modal view", async ({ page }) => {
  await media.expand(page);
});

// @scenario specs/behaviours/media-viewer.feature: Escape or the Close button returns the image to the document and restores focus
test("Escape or the Close button returns the image to the document and restores focus", async ({
  page,
}) => {
  await media.escapeOrClose(page);
});

// @scenario specs/behaviours/media-viewer.feature: Zoom and expanded state survive a refresh of the same file
test("Zoom and expanded state survive a refresh of the same file", async ({
  page,
}) => {
  await media.refresh(page);
});

// @scenario specs/behaviours/media-viewer.feature: An unsupported or binary file offers only a download
test("An unsupported or binary file offers only a download", async ({
  page,
}) => {
  await media.downloadOnly(page);
});

// @scenario specs/behaviours/media-viewer.feature: A media file keeps a Download file link beside its player
test("A media file keeps a Download file link beside its player", async ({
  page,
}) => {
  await media.downloadLink(page);
});
