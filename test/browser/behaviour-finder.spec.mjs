import { test } from "@playwright/test";
import { finder } from "./behaviour-finder-journeys.mjs";

// @scenario specs/behaviours/file-finder.feature: A keyboard shortcut opens the Search files dialog
test("A keyboard shortcut opens the Search files dialog", async ({ page }) => {
  await finder.shortcut(page);
});

// @scenario specs/behaviours/file-finder.feature: Ctrl+K in an open finder moves focus to the search field
test("Ctrl+K in an open finder moves focus to the search field", async ({
  page,
}) => {
  await finder.ctrlKMovesFocus(page);
});

// @scenario specs/behaviours/file-finder.feature: An empty search field asks for a query and lists no files
test("An empty search field asks for a query and lists no files", async ({
  page,
}) => {
  await finder.emptyField(page);
});

// @scenario specs/behaviours/file-finder.feature: Typing shows Waiting to search and then Searching after 150 milliseconds
test("Typing shows Waiting to search and then Searching after 150 milliseconds", async ({
  page,
}) => {
  await finder.debounce(page);
});

// @scenario specs/behaviours/file-finder.feature: A search query longer than 256 characters is refused before it is sent
test("A search query longer than 256 characters is refused before it is sent", async ({
  page,
}) => {
  await finder.lengthLimit(page);
});

// @scenario specs/behaviours/file-finder.feature: A query matches file names and relative paths in any letter case
test("A query matches file names and relative paths in any letter case", async ({
  page,
}) => {
  await finder.letterCase(page);
});

// @scenario specs/behaviours/file-finder.feature: Results rank by exact name, prefix, contains, path contains, then letters
test("Results rank by exact name, prefix, contains, path contains, then letters", async ({
  page,
}) => {
  await finder.ranking(page);
});

// @scenario specs/behaviours/file-finder.feature: Equal ranks are ordered by the tie breakers in turn
test("Equal ranks are ordered by the tie breakers in turn", async ({
  page,
}) => {
  await finder.tieBreakers(page);
});

// @scenario specs/behaviours/file-finder.feature: Files in a collapsed folder are found
test("Files in a collapsed folder are found", async ({ page }) => {
  await finder.collapsedFolder(page);
});

// @scenario specs/behaviours/file-finder.feature: Files inside an excluded folder are not found
test("Files inside an excluded folder are not found", async ({ page }) => {
  await finder.excludedFolders(page);
});

// @scenario specs/behaviours/file-finder.feature: A search that reaches a scan limit says the results may be incomplete
test("A search that reaches a scan limit says the results may be incomplete", async ({
  page,
}) => {
  await finder.scanLimits(page);
});

// @scenario specs/behaviours/file-finder.feature: The status reports how many files match
test("The status reports how many files match", async ({ page }) => {
  await finder.counts(page);
});

// @scenario specs/behaviours/file-finder.feature: Search lists at most 50 results and says results may be incomplete
test("Search lists at most 50 results and says results may be incomplete", async ({
  page,
}) => {
  await finder.fiftyResults(page);
});

// @scenario specs/behaviours/file-finder.feature: Up and Down move the highlight through the results and wrap around
test("Up and Down move the highlight through the results and wrap around", async ({
  page,
}) => {
  await finder.arrows(page);
});

// @scenario specs/behaviours/file-finder.feature: Enter opens the highlighted result or the first match when none is highlighted
test("Enter opens the highlighted result or the first match when none is highlighted", async ({
  page,
}) => {
  await finder.enter(page);
});

// @scenario specs/behaviours/file-finder.feature: Clicking a result opens that file
test("Clicking a result opens that file", async ({ page }) => {
  await finder.click(page);
});

// @scenario specs/behaviours/file-finder.feature: Escape closes the finder and returns focus to the control that opened it
test("Escape closes the finder and returns focus to the control that opened it", async ({
  page,
}) => {
  await finder.escape(page);
});

// @scenario specs/behaviours/file-finder.feature: A search response that arrives after the query changed is ignored
test("A search response that arrives after the query changed is ignored", async ({
  page,
}) => {
  await finder.staleResponse(page);
});

// @scenario specs/behaviours/file-finder.feature: A failed search shows its error message in the error colour
test("A failed search shows its error message in the error colour", async ({
  page,
}) => {
  await finder.failedSearch(page);
});
