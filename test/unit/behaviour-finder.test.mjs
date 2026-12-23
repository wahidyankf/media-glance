import assert from "node:assert/strict";
import test from "node:test";
import {
  behaviourViewer,
  boot,
  deferred,
  fileEntries,
  markdownFile,
  openedFile,
  pressKey,
  searchResponse,
  setPlatform,
  settle,
} from "./behaviour-viewer-dom.mjs";
import { repeatInOrder } from "#test/browser/in-order.mjs";

const DOWN_PRESSES_FOR_SECOND_MATCH = 2;
const DOWN_PRESSES_TO_WRAP = 4;
const REPORT_INDEX_DIGITS = 2;
const SEARCH_DEBOUNCE_MILLISECONDS = 150;
const SEARCH_RESULT_LIMIT = 50;
const SEVERAL_MATCHES = 3;

/**
 * @param {ReturnType<typeof behaviourViewer>} f
 * @returns {HTMLInputElement} The finder search field.
 */
const behaviourFinderInput = (f) => {
  const input = f.w.document.querySelector("#file-finder-query");
  assert.ok(input instanceof f.w.HTMLInputElement, "Expected finder input");
  return input;
};
/**
 * @param {ReturnType<typeof behaviourViewer>} f
 * @param {string} selector
 * @returns {HTMLElement} The expected fixture element.
 */
function requiredHtml(f, selector) {
  const element = f.w.document.querySelector(selector);
  assert.ok(element instanceof f.w.HTMLElement, `Expected HTML element ${selector}`);
  return element;
}

/**
 * @param {ReturnType<typeof behaviourViewer>} f
 * @returns {HTMLDialogElement} The finder dialog.
 */
function finderDialog(f) {
  const element = f.w.document.querySelector("#file-finder");
  assert.ok(element instanceof f.w.HTMLDialogElement, "Expected finder dialog");
  return element;
}

/**
 * @param {ReturnType<typeof behaviourViewer>} f
 * @returns {string | null} The status text.
 */
const behaviourFinderStatus = (f) => requiredHtml(f, "#file-finder-status").textContent;
/**
 * @param {ReturnType<typeof behaviourViewer>} f
 * @returns {HTMLElement[]} The options.
 */
const behaviourFinderOptions = (f) =>
  [...f.w.document.querySelectorAll('[role="option"]')].map((element) => {
    assert.ok(element instanceof f.w.HTMLElement, "Expected a finder option");
    return element;
  });
/**
 * @param {ReturnType<typeof behaviourViewer>} f
 * @returns {string[]} The search requests.
 */
const behaviourFinderSearches = (f) => f.requests.filter((route) => route.startsWith("api/search?"));

/**
 * @param {ReturnType<typeof behaviourViewer>} f
 * @param {string} query
 */
async function behaviourFinderSearchFor(f, query) {
  if (!finderDialog(f).open) {
    requiredHtml(f, "#search-files").click();
  }
  behaviourFinderInput(f).value = query;
  behaviourFinderInput(f).dispatchEvent(new f.w.Event("input", { bubbles: true }));
  await f.advanceTimers();
  await settle();
}

await test("fixture resize observer supplies its entries and itself", () => {
  const f = behaviourViewer();
  /** @type {Array<{entries: ResizeObserverEntry[], source: ResizeObserver}>} */
  const calls = [];
  const observer = new f.w.ResizeObserver((entries, source) => calls.push({ entries, source }));
  observer.observe(f.w.document.body);
  assert.equal(calls.length, 1);
  const [call] = calls;
  assert.ok(call);
  assert.deepEqual(call.entries, []);
  assert.equal(call.source, observer);
  observer.disconnect();
  f.close();
});

// @scenario specs/behaviours/file-finder.feature: A keyboard shortcut opens the Search files dialog
void test(
  "Ctrl+K opens the finder on a Mac and elsewhere, and Cmd+K never opens it",
  { concurrency: false },
  async (context) => {
    const platforms = ["MacIntel", "Win32", "Linux x86_64"];
    /** @type {Array<[KeyboardEventInit, boolean]>} */
    const shortcuts = [
      [{ ctrlKey: true, key: "k" }, true],
      [{ key: "k", metaKey: true }, false],
    ];
    await Promise.all(
      platforms.flatMap((platform) =>
        shortcuts.map(([init, open]) =>
          context.test(`${platform}: ${init.ctrlKey ? "Ctrl+K" : "Cmd+K"}`, async () => {
            const f = behaviourViewer({ "doc.md": markdownFile("doc.md") });
            setPlatform(f.w, platform);
            const app = await boot(f.w);
            await pressKey(f, init);
            assert.equal(finderDialog(f).open, open, `${platform} ${JSON.stringify(init)}`);
            if (open) {
              assert.equal(f.w.document.activeElement, behaviourFinderInput(f));
            }
            app.dispose();
            f.close();
          })
        )
      )
    );
  }
);

// @scenario specs/behaviours/file-finder.feature: Ctrl+K in an open finder moves focus to the search field
void test("Ctrl+K inside an open finder moves focus from its Close button to the query field", async () => {
  const f = behaviourViewer({ "doc.md": markdownFile("doc.md") });
  const app = await boot(f.w);
  requiredHtml(f, "#search-files").click();
  const close = f.w.document.querySelector("#file-finder-close");
  assert.ok(close instanceof f.w.HTMLElement, "Expected finder close button");
  close.focus();
  assert.equal(f.w.document.activeElement, close);
  await pressKey(f, { ctrlKey: true, key: "k" }, close);
  assert.equal(finderDialog(f).open, true);
  assert.equal(f.w.document.activeElement, behaviourFinderInput(f));
  app.dispose();
  f.close();
});

// @scenario specs/behaviours/file-finder.feature: An empty search field asks for a query and lists no files
void test("An empty query asks for a query, lists nothing and sends no request", async () => {
  const f = behaviourViewer({ "doc.md": markdownFile("doc.md") });
  const app = await boot(f.w);
  requiredHtml(f, "#search-files").click();
  assert.equal(behaviourFinderStatus(f), "Type to search files.");
  assert.equal(behaviourFinderOptions(f).length, 0);
  behaviourFinderInput(f).value = "   ";
  behaviourFinderInput(f).dispatchEvent(new f.w.Event("input", { bubbles: true }));
  await f.advanceTimers();
  assert.equal(behaviourFinderStatus(f), "Type to search files.");
  assert.equal(behaviourFinderOptions(f).length, 0);
  assert.equal(behaviourFinderSearches(f).length, 0);
  app.dispose();
  f.close();
});

// @scenario specs/behaviours/file-finder.feature: Typing shows Waiting to search and then Searching after 150 milliseconds
void test("Typing shows Waiting to search, then Searching once the 150 ms debounce ends", async () => {
  const pending = deferred();
  const f = behaviourViewer({ "doc.md": markdownFile("doc.md") }, { search: () => pending.response });
  const app = await boot(f.w);
  requiredHtml(f, "#search-files").click();
  behaviourFinderInput(f).value = "notes";
  behaviourFinderInput(f).dispatchEvent(new f.w.Event("input", { bubbles: true }));
  assert.equal(behaviourFinderStatus(f), "Waiting to search…");
  assert.equal(f.delays.at(-1), SEARCH_DEBOUNCE_MILLISECONDS);
  assert.equal(behaviourFinderSearches(f).length, 0);
  await f.advanceTimers();
  assert.equal(behaviourFinderStatus(f), "Searching…");
  assert.equal(behaviourFinderSearches(f).length, 1);
  pending.release(searchResponse([]));
  await settle();
  assert.equal(behaviourFinderStatus(f), "No matching files.");
  app.dispose();
  f.close();
});

// @scenario specs/behaviours/file-finder.feature: The status reports how many files match
void test("The status reports no matches, one file, or several files", { concurrency: false }, async (context) => {
  /** @type {Array<[number, string]>} */
  const rows = [
    [0, "No matching files."],
    [1, "1 file found."],
    [SEVERAL_MATCHES, "3 files found."],
  ];
  await Promise.all(
    rows.map(([count, text]) =>
      context.test(text, async () => {
        const names = Array.from({ length: count }, (_, index) => `report-${index}.md`);
        const f = behaviourViewer(
          { "doc.md": markdownFile("doc.md") },
          { search: () => searchResponse(fileEntries(names)) }
        );
        const app = await boot(f.w);
        await behaviourFinderSearchFor(f, "report");
        assert.equal(behaviourFinderStatus(f), text);
        assert.equal(behaviourFinderOptions(f).length, count);
        app.dispose();
        f.close();
      })
    )
  );
});

// @scenario specs/behaviours/file-finder.feature: Search lists at most 50 results and says results may be incomplete
void test("Search lists at most 50 results and says that results may be incomplete", async () => {
  const names = Array.from(
    { length: 60 },
    (_, index) => `report-${String(index).padStart(REPORT_INDEX_DIGITS, "0")}.md`
  );
  const f = behaviourViewer(
    { "doc.md": markdownFile("doc.md") },
    { search: () => searchResponse(fileEntries(names), true) }
  );
  const app = await boot(f.w);
  await behaviourFinderSearchFor(f, "report");
  const options = behaviourFinderOptions(f);
  assert.equal(options.length, SEARCH_RESULT_LIMIT);
  const first = options.at(0);
  const last = options.at(-1);
  assert.ok(first);
  assert.ok(last);
  assert.equal(first.dataset.path, "report-00.md");
  assert.equal(last.dataset.path, "report-49.md");
  assert.equal(behaviourFinderStatus(f), "50 files found; results may be incomplete.");
  app.dispose();
  f.close();
});

// @scenario specs/behaviours/file-finder.feature: Up and Down move the highlight through the results and wrap around
void test("Down and Up move the highlight through the results and wrap around", async () => {
  const f = behaviourViewer(
    { "doc.md": markdownFile("doc.md") },
    { search: () => searchResponse(fileEntries(["a.md", "b.md", "c.md"])) }
  );
  const app = await boot(f.w);
  await behaviourFinderSearchFor(f, "md");
  const selected = () => behaviourFinderOptions(f).map((option) => option.getAttribute("aria-selected") === "true");
  await repeatInOrder(DOWN_PRESSES_TO_WRAP, async () => {
    await pressKey(f, { key: "ArrowDown" }, behaviourFinderInput(f));
  });
  assert.deepEqual(selected(), [true, false, false]);
  await pressKey(f, { key: "ArrowUp" }, behaviourFinderInput(f));
  assert.deepEqual(selected(), [false, false, true]);
  app.dispose();
  f.close();
});

// @scenario specs/behaviours/file-finder.feature: Enter opens the highlighted result or the first match when none is highlighted
void test(
  "Enter opens the highlighted result, or the first match when none is highlighted",
  { concurrency: false },
  async (context) => {
    /** @type {Array<[number, string]>} */
    const rows = [
      [0, "a.md"],
      [DOWN_PRESSES_FOR_SECOND_MATCH, "b.md"],
    ];
    await Promise.all(
      rows.map(([downPresses, opened]) =>
        context.test(`${downPresses} Down presses opens ${opened}`, async () => {
          const f = behaviourViewer(
            {
              "a.md": markdownFile("a.md"),
              "b.md": markdownFile("b.md"),
              "c.md": markdownFile("c.md"),
              "doc.md": markdownFile("doc.md"),
            },
            { search: () => searchResponse(fileEntries(["a.md", "b.md", "c.md"])) }
          );
          const app = await boot(f.w);
          await behaviourFinderSearchFor(f, "md");
          await repeatInOrder(downPresses, async () => {
            await pressKey(f, { key: "ArrowDown" }, behaviourFinderInput(f));
          });
          await pressKey(f, { key: "Enter" }, behaviourFinderInput(f));
          await settle();
          assert.equal(f.w.location.search, `?file=${opened}`);
          assert.equal(openedFile(f), opened);
          assert.equal(finderDialog(f).open, false);
          app.dispose();
          f.close();
        })
      )
    );
  }
);

// @scenario specs/behaviours/file-finder.feature: Clicking a result opens that file
void test("Clicking a result opens that file in the document panel", async () => {
  const f = behaviourViewer(
    { "doc.md": markdownFile("doc.md"), "plan.md": markdownFile("plan.md") },
    { search: () => searchResponse(fileEntries(["plan.md"])) }
  );
  const app = await boot(f.w);
  await behaviourFinderSearchFor(f, "plan");
  const [option] = behaviourFinderOptions(f);
  assert.ok(option);
  option.click();
  await settle();
  assert.equal(f.w.location.search, "?file=plan.md");
  assert.equal(openedFile(f), "plan.md");
  assert.equal(finderDialog(f).open, false);
  app.dispose();
  f.close();
});

// @scenario specs/behaviours/file-finder.feature: A failed search shows its error message in the error colour
void test("A failed search shows its message with the error style and no results", async () => {
  const f = behaviourViewer(
    { "doc.md": markdownFile("doc.md") },
    { search: () => new Response("search denied", { status: 500 }) }
  );
  const app = await boot(f.w);
  await behaviourFinderSearchFor(f, "notes");
  const status = requiredHtml(f, "#file-finder-status");
  assert.equal(status.textContent, "search denied");
  assert.equal(status.classList.contains("error"), true);
  assert.equal(behaviourFinderOptions(f).length, 0);
  app.dispose();
  f.close();
});

// @scenario specs/behaviours/file-finder.feature: Escape closes the finder and returns focus to the control that opened it
void test("The dialog's own cancel and close events also close it and return focus to the opener", async () => {
  const f = behaviourViewer({ "doc.md": markdownFile("doc.md") });
  const app = await boot(f.w);
  const opener = requiredHtml(f, "#search-files");
  opener.focus();
  opener.click();
  const dialog = finderDialog(f);
  dialog.dispatchEvent(new f.w.Event("cancel", { cancelable: true }));
  assert.equal(dialog.open, false);
  assert.equal(f.w.document.activeElement, opener);
  opener.click();
  requiredHtml(f, "#file-finder-close").focus();
  dialog.dispatchEvent(new f.w.Event("close"));
  assert.equal(f.w.document.activeElement, opener);
  app.dispose();
  f.close();
});
