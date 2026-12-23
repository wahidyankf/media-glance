// Browser journeys for the file finder scenarios. Each journey runs in a page the caller provides, against a viewer
// that it starts from the built binary over its own synthetic workspace.
import assert from "node:assert/strict";
import { dialogIsOpen, openBehaviourFile, withBehaviourViewer } from "./behaviour-viewer.mjs";
import { inOrder, repeatInOrder } from "./in-order.mjs";

/** @import { Locator, Page } from "@playwright/test" */

const EXPECTED_MIN_DEBOUNCE_MS = 120;
const VALID_QUERY_INPUT_LENGTH = 256;
const EXPECTED_SENT_QUERY_LENGTH = 256;
const OVERSIZED_QUERY_INPUT_LENGTH = 257;
const OVERSIZED_QUERY_SETTLE_MS = 400;
const BULK_FILENAME_DIGITS = 5;
const RESULT_FIXTURE_FILE_COUNT = 60;
const RESULT_FILENAME_DIGITS = 2;
const EXPECTED_RESULT_LIMIT = 50;
const ARROW_KEY_PRESSES = 4;
const LATE_RESULT_SETTLE_MS = 300;

const EXPECTED_MULTI_FILE_MATCHES = 3;
const SELECT_SECOND_MATCH_DOWN_PRESSES = 2;

/**
 * @param {Page} page
 * @returns {Locator} The finder input locator.
 */
const finderInput = (page) => page.locator("#file-finder-query");
/**
 * @param {Page} page
 * @returns {Locator} The finder status locator.
 */
const finderStatus = (page) => page.locator("#file-finder-status");

/** @param {Page} page */
async function openFinder(page) {
  await page.locator("#search-files").click();
  await page.locator("#file-finder[open]").waitFor();
}

/**
 * @param {Page} page
 * @param {string} text
 */
async function waitForStatus(page, text) {
  await page.waitForFunction(
    (expected) => document.querySelector("#file-finder-status")?.textContent === expected,
    text
  );
}

/**
 * @param {Page} page
 * @returns {Promise<Array<string | undefined>>} The paths shown by the finder.
 */
async function listedPaths(page) {
  return page.locator('[role="option"]').evaluateAll((options) => options.map((option) => option.dataset.path));
}

/**
 * @param {Page} page
 * @param {string} query
 */
async function searchFor(page, query) {
  await finderInput(page).fill(query);
}

/**
 * @param {string[]} names
 * @returns {Record<string, string>} A synthetic markdown file for each name.
 */
const notesFiles = (names) => Object.fromEntries(names.map((name) => [name, "# Note\n"]));

/** @satisfies {Record<string, (page: Page) => Promise<void>>} */
export const finder = {
  // MG-FINDER-12: Down and Up move the highlight and wrap around.
  async arrows(page) {
    await withBehaviourViewer({ files: notesFiles(["a.md", "b.md", "c.md"]), initial: "a.md" }, async (viewer) => {
      await openBehaviourFile(page, viewer, "a.md");
      await openFinder(page);
      await searchFor(page, "md");
      await waitForStatus(page, "3 files found.");
      await repeatInOrder(ARROW_KEY_PRESSES, async () => {
        await page.keyboard.press("ArrowDown");
      });
      const selected = () =>
        page
          .locator('[role="option"]')
          .evaluateAll((options) => options.map((option) => option.getAttribute("aria-selected")));
      assert.deepEqual(await selected(), ["true", "false", "false"]);
      await page.keyboard.press("ArrowUp");
      assert.deepEqual(await selected(), ["false", "false", "true"]);
    });
  },

  // MG-FINDER-14: clicking a result opens that file.
  async click(page) {
    await withBehaviourViewer(
      {
        files: { "doc.md": "# Doc\n", "plan.md": "# Plan\n" },
        initial: "doc.md",
      },
      async (viewer) => {
        await openBehaviourFile(page, viewer, "doc.md");
        await openFinder(page);
        await searchFor(page, "plan");
        await waitForStatus(page, "1 file found.");
        await page.locator('[role="option"]', { hasText: "plan.md" }).click();
        await page.locator(".file-title", { hasText: "plan.md" }).waitFor();
        assert.equal(await dialogIsOpen(page, "#file-finder"), false);
      }
    );
  },

  // MG-FINDER-09: a file in a folder that is collapsed in the sidebar is found.
  async collapsedFolder(page) {
    await withBehaviourViewer(
      {
        files: { "archive/deep-notes.md": "# Deep\n", "doc.md": "# Doc\n" },
        initial: "doc.md",
      },
      async (viewer) => {
        await openBehaviourFile(page, viewer, "doc.md");
        await openFinder(page);
        await searchFor(page, "deep-notes");
        await waitForStatus(page, "1 file found.");
        assert.deepEqual(await listedPaths(page), ["archive/deep-notes.md"]);
      }
    );
  },

  // MG-FINDER-11: the status reports zero, one, or several matching files.
  async counts(page) {
    /** @type {Array<[number, string]>} */
    const cases = [
      [0, "No matching files."],
      [1, "1 file found."],
      [EXPECTED_MULTI_FILE_MATCHES, "3 files found."],
    ];
    await inOrder(cases, async ([count, text]) => {
      /** @type {Record<string, string>} */
      const files = { "doc.md": "# Doc\n" };
      for (let index = 0; index < count; index += 1) {
        files[`report-${index}.md`] = "# Report\n";
      }
      await withBehaviourViewer({ files, initial: "doc.md" }, async (viewer) => {
        await openBehaviourFile(page, viewer, "doc.md");
        await openFinder(page);
        await searchFor(page, "report");
        await waitForStatus(page, text);
        const paths = await listedPaths(page);
        assert.equal(paths.length, count);
      });
    });
  },

  // MG-FINDER-02: Ctrl+K inside the open dialog moves focus from Close to the query field.
  async ctrlKMovesFocus(page) {
    await withBehaviourViewer({ files: { "doc.md": "# Doc\n" }, initial: "doc.md" }, async (viewer) => {
      await openBehaviourFile(page, viewer, "doc.md");
      await openFinder(page);
      await page.locator("#file-finder-close").focus();
      await page.keyboard.press("Control+K");
      const focused = await page.evaluate(() => document.activeElement?.id);
      assert.equal(focused, "file-finder-query");
    });
  },

  // MG-FINDER-04: typing shows Waiting to search, then Searching once the debounce ends and the request goes out.
  async debounce(page) {
    await withBehaviourViewer({ files: { "doc.md": "# Doc\n" }, initial: "doc.md" }, async (viewer) => {
      await openBehaviourFile(page, viewer, "doc.md");
      /** @type {PromiseWithResolvers<void>} */
      const { promise: gate, resolve: release } = Promise.withResolvers();
      await page.route("**/api/search?**", async (route) => {
        await gate;
        await route.continue();
      });
      await openFinder(page);
      const typed = Date.now();
      await searchFor(page, "notes");
      assert.equal(await finderStatus(page).textContent(), "Waiting to search…");
      const request = await page.waitForRequest((candidate) => candidate.url().includes("api/search?"));
      assert.ok(Date.now() - typed >= EXPECTED_MIN_DEBOUNCE_MS, "the search waits for the debounce");
      assert.equal(new URL(request.url()).searchParams.get("q"), "notes");
      await waitForStatus(page, "Searching…");
      release();
      await waitForStatus(page, "No matching files.");
      await page.unroute("**/api/search?**");
    });
  },

  // MG-FINDER-03: an empty field asks for a query and lists no files.
  async emptyField(page) {
    await withBehaviourViewer({ files: { "doc.md": "# Doc\n" }, initial: "doc.md" }, async (viewer) => {
      await openBehaviourFile(page, viewer, "doc.md");
      await openFinder(page);
      assert.equal(await finderStatus(page).textContent(), "Type to search files.");
      assert.deepEqual(await listedPaths(page), []);
    });
  },

  // MG-FINDER-13: Enter opens the highlighted result, or the first match when none is highlighted.
  async enter(page) {
    const files = {
      "start.txt": "start\n",
      ...notesFiles(["a.md", "b.md", "c.md"]),
    };
    await withBehaviourViewer({ files, initial: "start.txt" }, async (viewer) => {
      /** @type {Array<[number, string]>} */
      const cases = [
        [0, "a.md"],
        [SELECT_SECOND_MATCH_DOWN_PRESSES, "b.md"],
      ];
      await inOrder(cases, async ([downPresses, opened]) => {
        await openBehaviourFile(page, viewer, "start.txt");
        await openFinder(page);
        await searchFor(page, "md");
        await waitForStatus(page, "3 files found.");
        await repeatInOrder(downPresses, async () => {
          await page.keyboard.press("ArrowDown");
        });
        await page.keyboard.press("Enter");
        await page.locator(".file-title", { hasText: opened }).waitFor();
        assert.equal(await dialogIsOpen(page, "#file-finder"), false);
      });
    });
  },

  // MG-FINDER-14: Escape closes the dialog and returns focus to the Search files button.
  async escape(page) {
    await withBehaviourViewer({ files: { "doc.md": "# Doc\n" }, initial: "doc.md" }, async (viewer) => {
      await openBehaviourFile(page, viewer, "doc.md");
      await page.locator("#search-files").click();
      await page.keyboard.press("Escape");
      await page.locator("#file-finder").waitFor({ state: "hidden" });
      assert.equal(await page.evaluate(() => document.activeElement?.id), "search-files");
    });
  },

  // MG-FINDER-09: files inside an excluded folder are never listed.
  async excludedFolders(page) {
    await inOrder([".git", "node_modules", ".cache", "worktrees"], async (folder) => {
      await withBehaviourViewer(
        {
          files: {
            "doc.md": "# Doc\n",
            [`${folder}/secret-plan.md`]: "secret\n",
          },
          initial: "doc.md",
        },
        async (viewer) => {
          await openBehaviourFile(page, viewer, "doc.md");
          await openFinder(page);
          await searchFor(page, "secret-plan");
          await waitForStatus(page, "No matching files.");
          assert.deepEqual(await listedPaths(page), [], folder);
          await page.keyboard.press("Escape");
        }
      );
    });
  },

  // MG-FINDER-15: a failed search shows its message in the error style.
  async failedSearch(page) {
    await withBehaviourViewer({ files: { "doc.md": "# Doc\n" }, initial: "doc.md" }, async (viewer) => {
      await openBehaviourFile(page, viewer, "doc.md");
      await page.route("**/api/search?**", (route) =>
        route.fulfill({
          body: "search denied",
          contentType: "text/plain",
          status: 500,
        })
      );
      await openFinder(page);
      await searchFor(page, "notes");
      await waitForStatus(page, "search denied");
      const colours = await page.evaluate(() => {
        const probe = document.createElement("span");
        probe.className = "error";
        document.body.append(probe);
        const expected = getComputedStyle(probe).color;
        probe.remove();
        const status = document.querySelector("#file-finder-status");
        if (!status) {
          throw new Error("Expected finder status");
        }
        return {
          actual: getComputedStyle(status).color,
          expected,
        };
      });
      assert.equal(colours.actual, colours.expected);
      await page.unroute("**/api/search?**");
    });
  },

  // MG-FINDER-11: at most 50 results are listed, and the status says results may be incomplete.
  async fiftyResults(page) {
    /** @type {Record<string, string>} */
    const files = { "doc.md": "# Doc\n" };
    for (let index = 0; index < RESULT_FIXTURE_FILE_COUNT; index += 1) {
      files[`report-${String(index).padStart(RESULT_FILENAME_DIGITS, "0")}.md`] = "# Report\n";
    }
    await withBehaviourViewer({ files, initial: "doc.md" }, async (viewer) => {
      await openBehaviourFile(page, viewer, "doc.md");
      await openFinder(page);
      await searchFor(page, "report");
      await waitForStatus(page, "50 files found; results may be incomplete.");
      const paths = await listedPaths(page);
      assert.equal(paths.length, EXPECTED_RESULT_LIMIT);
    });
  },

  // MG-FINDER-05: 256 characters are sent; 257 are refused before any request.
  async lengthLimit(page) {
    await withBehaviourViewer({ files: { "doc.md": "# Doc\n" }, initial: "doc.md" }, async (viewer) => {
      await openBehaviourFile(page, viewer, "doc.md");
      /** @type {string[]} */
      const sent = [];
      page.on("request", (request) => {
        if (request.url().includes("api/search?")) {
          sent.push(request.url());
        }
      });
      await openFinder(page);
      await searchFor(page, "x".repeat(VALID_QUERY_INPUT_LENGTH));
      await waitForStatus(page, "No matching files.");
      assert.equal(sent.length, 1);
      const [firstRequest] = sent;
      assert.ok(firstRequest);
      assert.equal(new URL(firstRequest).searchParams.get("q")?.length, EXPECTED_SENT_QUERY_LENGTH);
      await searchFor(page, "x".repeat(OVERSIZED_QUERY_INPUT_LENGTH));
      await waitForStatus(page, "Search queries can contain at most 256 characters.");
      await page.waitForTimeout(OVERSIZED_QUERY_SETTLE_MS);
      assert.equal(sent.length, 1, "the 257-character query is never sent");
    });
  },

  // MG-FINDER-06: a query matches names and relative paths in any letter case.
  async letterCase(page) {
    await withBehaviourViewer(
      {
        files: { "Plan.md": "# Plan\n", "docs/Guide.md": "# Guide\n" },
        initial: "Plan.md",
      },
      async (viewer) => {
        await openBehaviourFile(page, viewer, "Plan.md");
        await openFinder(page);
        /** @type {Array<[string, string]>} */
        const cases = [
          ["PLAN", "Plan.md"],
          ["DOCS/GUIDE", "docs/Guide.md"],
        ];
        await inOrder(cases, async ([query, listed]) => {
          await searchFor(page, query);
          await waitForStatus(page, "1 file found.");
          assert.deepEqual(await listedPaths(page), [listed], query);
        });
      }
    );
  },

  // MG-FINDER-07: exact name, prefix, name contains, path contains, then letters.
  async ranking(page) {
    const names = ["notes", "notes-draft.md", "my-notes.md", "archive/notes/readme.md", "n-o-t-e-s-list.txt"];
    await withBehaviourViewer({ files: notesFiles(names), initial: "notes" }, async (viewer) => {
      await openBehaviourFile(page, viewer, "notes");
      await openFinder(page);
      await searchFor(page, "notes");
      await waitForStatus(page, "5 files found.");
      assert.deepEqual(await listedPaths(page), names);
    });
  },

  // MG-FINDER-10: more than 50,000 entries, or a folder nested more than 64 levels, makes results incomplete.
  // The scan's two-second limit cannot be forced from a browser run and is proven only by the Go unit test.
  async scanLimits(page) {
    const bulk = Object.fromEntries(
      Array.from({ length: 50_001 }, (_, index) => [
        `bulk/entry-${String(index).padStart(BULK_FILENAME_DIGITS, "0")}.txt`,
        "x",
      ])
    );
    await withBehaviourViewer({ files: { ...bulk, "doc.md": "# Doc\n" }, initial: "doc.md" }, async (viewer) => {
      await openBehaviourFile(page, viewer, "doc.md");
      await openFinder(page);
      await searchFor(page, "report");
      await page.waitForFunction(() =>
        document.querySelector("#file-finder-status")?.textContent.includes("may be incomplete")
      );
    });
    const levels = Array.from({ length: 66 }, (_, index) => `level-${index}`).join("/");
    await withBehaviourViewer(
      {
        files: {
          [`deep/${levels}/inner.md`]: "# Inner\n",
          "doc.md": "# Doc\n",
        },
        initial: "doc.md",
      },
      async (viewer) => {
        await openBehaviourFile(page, viewer, "doc.md");
        await openFinder(page);
        await searchFor(page, "report");
        await page.waitForFunction(() =>
          document.querySelector("#file-finder-status")?.textContent.includes("may be incomplete")
        );
      }
    );
  },

  // MG-FINDER-01: Ctrl+K opens the dialog on a Mac and elsewhere; Cmd+K does not.
  async shortcut(page) {
    await withBehaviourViewer({ files: { "doc.md": "# Doc\n" }, initial: "doc.md" }, async (viewer) => {
      await openBehaviourFile(page, viewer, "doc.md");
      await page.keyboard.press("Control+K");
      assert.equal(await dialogIsOpen(page, "#file-finder"), true, "Ctrl+K opens on Linux");
      await page.keyboard.press("Escape");
      await page.keyboard.press("Meta+K");
      assert.equal(await dialogIsOpen(page, "#file-finder"), false, "Cmd+K does nothing");
      const mac = await page.context().newPage();
      try {
        await mac.addInitScript(() => {
          Object.defineProperty(Navigator.prototype, "platform", {
            get: () => "MacIntel",
          });
        });
        await openBehaviourFile(mac, viewer, "doc.md");
        await mac.keyboard.press("Control+K");
        assert.equal(await dialogIsOpen(mac, "#file-finder"), true, "Ctrl+K opens on a Mac");
        await mac.keyboard.press("Escape");
        await mac.keyboard.press("Meta+K");
        assert.equal(await dialogIsOpen(mac, "#file-finder"), false, "Cmd+K does nothing on a Mac");
      } finally {
        await mac.close();
      }
    });
  },

  // MG-FINDER-15: a response for an older query is ignored once the query has changed.
  async staleResponse(page) {
    await withBehaviourViewer({ files: { "doc.md": "# Doc\n" }, initial: "doc.md" }, async (viewer) => {
      await openBehaviourFile(page, viewer, "doc.md");
      /** @type {PromiseWithResolvers<void>} */
      const { promise: gate, resolve: release } = Promise.withResolvers();
      await page.route("**/api/search?**", async (route) => {
        if (new URL(route.request().url()).searchParams.get("q") !== "notes") {
          return route.continue();
        }
        await gate;
        await route.fulfill({
          body: JSON.stringify({
            entries: [{ name: "notes.md", path: "notes.md" }],
            incomplete: false,
          }),
          contentType: "application/json",
        });
      });
      await openFinder(page);
      await searchFor(page, "notes");
      await page.waitForRequest((request) => request.url().includes("q=notes"));
      await searchFor(page, "plan");
      await waitForStatus(page, "No matching files.");
      release();
      await page.waitForTimeout(LATE_RESULT_SETTLE_MS);
      assert.deepEqual(await listedPaths(page), []);
      assert.equal(await finderStatus(page).textContent(), "No matching files.");
      await page.unroute("**/api/search?**");
    });
  },

  // MG-FINDER-08: equal ranks are ordered by gap, earlier match, shorter path, then alphabetical order.
  async tieBreakers(page) {
    /** @type {Array<[string, string]>} */
    const cases = [
      ["a-bq.txt", "a-x-b.txt"],
      ["xab.txt", "yyab.txt"],
      ["ab.txt", "dir/ab.txt"],
      ["ab-a.txt", "ab-b.txt"],
    ];
    await inOrder(cases, async ([first, second]) => {
      await withBehaviourViewer({ files: notesFiles([first, second]), initial: first }, async (viewer) => {
        await openBehaviourFile(page, viewer, first);
        await openFinder(page);
        await searchFor(page, "ab");
        await waitForStatus(page, "2 files found.");
        assert.deepEqual(await listedPaths(page), [first, second]);
        await page.keyboard.press("Escape");
      });
    });
  },
};
