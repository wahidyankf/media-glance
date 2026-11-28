import { test } from "@playwright/test";
import { history } from "./behaviour-history-journeys.mjs";

// @scenario specs/behaviours/file-history.feature: Ctrl+O goes back to the file opened before the current one
test("Ctrl+O goes back to the file opened before the current one", async ({
  page,
}) => {
  await history.back(page);
});

// @scenario specs/behaviours/file-history.feature: Ctrl+I goes forward again after going back
test("Ctrl+I goes forward again after going back", async ({ page }) => {
  await history.forward(page);
});

// @scenario specs/behaviours/file-history.feature: Opening a different file adds it to the history
test("Opening a different file adds it to the history", async ({ page }) => {
  await history.back(page);
});

// @scenario specs/behaviours/file-history.feature: Reopening the current file adds nothing to the history
test("Reopening the current file adds nothing to the history", async ({
  page,
}) => {
  await history.reopenCurrent(page);
});

// @scenario specs/behaviours/file-history.feature: Opening a file after going back drops the forward files
test("Opening a file after going back drops the forward files", async ({
  page,
}) => {
  await history.dropsForward(page);
});

// @scenario specs/behaviours/file-history.feature: A file that no longer opens is skipped and removed from the history
test("A file that no longer opens is skipped and removed from the history", async ({
  page,
}) => {
  await history.skipsUnavailable(page);
});

// @scenario specs/behaviours/file-history.feature: Browser Back moves the position without adding a history entry
test("Browser Back moves the position without adding a history entry", async ({
  page,
}) => {
  await history.browserBack(page);
});

// @scenario specs/behaviours/file-history.feature: Reloading the page starts a new history
test("Reloading the page starts a new history", async ({ page }) => {
  await history.reloadStartsNew(page);
});

// @scenario specs/behaviours/file-history.feature: Ctrl+O and Ctrl+I do nothing in the finder, a text field or with another modifier
test("Ctrl+O and Ctrl+I do nothing in the finder, a text field or with another modifier", async ({
  page,
}) => {
  await history.ignoredKeys(page);
});

// @scenario specs/behaviours/file-history.feature: On macOS Ctrl+O still goes back through the history
test("On macOS Ctrl+O still goes back through the history", async ({
  page,
}) => {
  await history.macBack(page);
});

// @scenario specs/behaviours/file-history.feature: Ctrl+O and Ctrl+I do nothing at either end of the history
test("Ctrl+O and Ctrl+I do nothing at either end of the history", async ({
  page,
}) => {
  await history.bothEnds(page);
});

// @scenario specs/behaviours/file-history.feature: A focused PDF pane takes Ctrl+O and Ctrl+I
test("A focused PDF pane takes Ctrl+O and Ctrl+I", async ({ page }) => {
  await history.pdfPane(page);
});
