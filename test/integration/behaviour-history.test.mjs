import test, { after, before } from "node:test";
import { chromium } from "@playwright/test";
import { history } from "../browser/behaviour-history-journeys.mjs";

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

// @scenario specs/behaviours/file-history.feature: Ctrl+O goes back to the file opened before the current one
test("Ctrl+O goes back to the file opened before the current one", () =>
  inPage(history.back));

// @scenario specs/behaviours/file-history.feature: Ctrl+I goes forward again after going back
test("Ctrl+I goes forward again after going back", () =>
  inPage(history.forward));

// @scenario specs/behaviours/file-history.feature: Opening a different file adds it to the history
test("Opening a different file adds it to the history", () =>
  inPage(history.back));

// @scenario specs/behaviours/file-history.feature: Reopening the current file adds nothing to the history
test("Reopening the current file adds nothing to the history", () =>
  inPage(history.reopenCurrent));

// @scenario specs/behaviours/file-history.feature: Opening a file after going back drops the forward files
test("Opening a file after going back drops the forward files", () =>
  inPage(history.dropsForward));

// @scenario specs/behaviours/file-history.feature: A file that no longer opens is skipped and removed from the history
test("A file that no longer opens is skipped and removed from the history", () =>
  inPage(history.skipsUnavailable));

// @scenario specs/behaviours/file-history.feature: Browser Back moves the position without adding a history entry
test("Browser Back moves the position without adding a history entry", () =>
  inPage(history.browserBack));

// @scenario specs/behaviours/file-history.feature: Reloading the page starts a new history
test("Reloading the page starts a new history", () =>
  inPage(history.reloadStartsNew));

// @scenario specs/behaviours/file-history.feature: Ctrl+O and Ctrl+I do nothing in the finder, a text field or with another modifier
test("Ctrl+O and Ctrl+I do nothing in the finder, a text field or with another modifier", () =>
  inPage(history.ignoredKeys));

// @scenario specs/behaviours/file-history.feature: On macOS Ctrl+O still goes back through the history
test("On macOS Ctrl+O still goes back through the history", () =>
  inPage(history.macBack));

// @scenario specs/behaviours/file-history.feature: Ctrl+O and Ctrl+I do nothing at either end of the history
test("Ctrl+O and Ctrl+I do nothing at either end of the history", () =>
  inPage(history.bothEnds));

// @scenario specs/behaviours/file-history.feature: A focused PDF pane takes Ctrl+O and Ctrl+I
test("A focused PDF pane takes Ctrl+O and Ctrl+I", () =>
  inPage(history.pdfPane));
