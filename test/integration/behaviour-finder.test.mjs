import test, { after, before } from "node:test";
import { chromium } from "@playwright/test";
import { finder } from "../browser/behaviour-finder-journeys.mjs";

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

// @scenario specs/behaviours/file-finder.feature: A keyboard shortcut opens the Search files dialog
test("A keyboard shortcut opens the Search files dialog", () =>
  inPage(finder.shortcut));

// @scenario specs/behaviours/file-finder.feature: Ctrl+K in an open finder moves focus to the search field
test("Ctrl+K in an open finder moves focus to the search field", () =>
  inPage(finder.ctrlKMovesFocus));

// @scenario specs/behaviours/file-finder.feature: An empty search field asks for a query and lists no files
test("An empty search field asks for a query and lists no files", () =>
  inPage(finder.emptyField));

// @scenario specs/behaviours/file-finder.feature: Typing shows Waiting to search and then Searching after 150 milliseconds
test("Typing shows Waiting to search and then Searching after 150 milliseconds", () =>
  inPage(finder.debounce));

// @scenario specs/behaviours/file-finder.feature: A search query longer than 256 characters is refused before it is sent
test("A search query longer than 256 characters is refused before it is sent", () =>
  inPage(finder.lengthLimit));

// @scenario specs/behaviours/file-finder.feature: A query matches file names and relative paths in any letter case
test("A query matches file names and relative paths in any letter case", () =>
  inPage(finder.letterCase));

// @scenario specs/behaviours/file-finder.feature: Results rank by exact name, prefix, contains, path contains, then letters
test("Results rank by exact name, prefix, contains, path contains, then letters", () =>
  inPage(finder.ranking));

// @scenario specs/behaviours/file-finder.feature: Equal ranks are ordered by the tie breakers in turn
test("Equal ranks are ordered by the tie breakers in turn", () =>
  inPage(finder.tieBreakers));

// @scenario specs/behaviours/file-finder.feature: Files in a collapsed folder are found
test("Files in a collapsed folder are found", () =>
  inPage(finder.collapsedFolder));

// @scenario specs/behaviours/file-finder.feature: Files inside an excluded folder are not found
test("Files inside an excluded folder are not found", () =>
  inPage(finder.excludedFolders));

// @scenario specs/behaviours/file-finder.feature: A search that reaches a scan limit says the results may be incomplete
test("A search that reaches a scan limit says the results may be incomplete", () =>
  inPage(finder.scanLimits));

// @scenario specs/behaviours/file-finder.feature: The status reports how many files match
test("The status reports how many files match", () => inPage(finder.counts));

// @scenario specs/behaviours/file-finder.feature: Search lists at most 50 results and says results may be incomplete
test("Search lists at most 50 results and says results may be incomplete", () =>
  inPage(finder.fiftyResults));

// @scenario specs/behaviours/file-finder.feature: Up and Down move the highlight through the results and wrap around
test("Up and Down move the highlight through the results and wrap around", () =>
  inPage(finder.arrows));

// @scenario specs/behaviours/file-finder.feature: Enter opens the highlighted result or the first match when none is highlighted
test("Enter opens the highlighted result or the first match when none is highlighted", () =>
  inPage(finder.enter));

// @scenario specs/behaviours/file-finder.feature: Clicking a result opens that file
test("Clicking a result opens that file", () => inPage(finder.click));

// @scenario specs/behaviours/file-finder.feature: Escape closes the finder and returns focus to the control that opened it
test("Escape closes the finder and returns focus to the control that opened it", () =>
  inPage(finder.escape));

// @scenario specs/behaviours/file-finder.feature: A search response that arrives after the query changed is ignored
test("A search response that arrives after the query changed is ignored", () =>
  inPage(finder.staleResponse));

// @scenario specs/behaviours/file-finder.feature: A failed search shows its error message in the error colour
test("A failed search shows its error message in the error colour", () =>
  inPage(finder.failedSearch));
