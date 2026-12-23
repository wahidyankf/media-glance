// Browser journeys for the file history scenarios. Each journey starts its own viewer over a synthetic workspace.
import assert from "node:assert/strict";
import { openBehaviourFile, pdfBytes, withBehaviourViewer } from "./behaviour-viewer.mjs";
import { inOrder } from "./in-order.mjs";

/** @import { Page } from "@playwright/test" */

const HISTORY_SETTLE_MS = 250;

const historyFiles = {
  "one.md": "# One\n\n[Two](two.md) · [Three](three.md) · [Same](one.md) · [Report](report.pdf)\n",
  "report.pdf": pdfBytes,
  "three.md": "# Three\n",
  "two.md": "# Two\n\n[Again](two.md) · [Three](three.md) · [One](one.md)\n",
};

/**
 * @param {Page} page
 * @returns {Promise<string | null>} The displayed file name.
 */
const shownFile = (page) => page.locator(".file-title").textContent();

/**
 * @param {Page} page
 * @param {string} name
 */
async function clickLink(page, name) {
  await page.getByRole("link", { exact: true, name }).click();
}

/**
 * @param {Page} page
 * @param {string} name
 */
async function waitForFile(page, name) {
  await page.locator(".file-title", { hasText: name }).waitFor();
}

// Gives the page time to act on a key before the file title is read, so a wrong action cannot pass.
/** @param {Page} page */
async function settleKeys(page) {
  await page.waitForTimeout(HISTORY_SETTLE_MS);
}

/**
 * @param {(viewer: import("./behaviour-viewer.mjs").BehaviourViewer) => Promise<void>} journey
 * @returns {Promise<void>} The history journey.
 */
async function withHistory(journey) {
  return withBehaviourViewer({ files: historyFiles, initial: "one.md" }, journey);
}

/** @satisfies {Record<string, (page: Page) => Promise<void>>} */
export const history = {
  // MG-HISTORY-01 and MG-HISTORY-02: Ctrl+O goes back to the file opened before the current one.
  async back(page) {
    await withHistory(async (viewer) => {
      await openBehaviourFile(page, viewer, "one.md");
      await clickLink(page, "Two");
      await waitForFile(page, "two.md");
      await page.keyboard.press("Control+O");
      await waitForFile(page, "one.md");
      assert.equal(await shownFile(page), "one.md");
    });
  },

  // MG-HISTORY-08: Ctrl+O and Ctrl+I do nothing at either end of the history.
  async bothEnds(page) {
    await withHistory(async (viewer) => {
      await openBehaviourFile(page, viewer, "one.md");
      await page.keyboard.press("Control+O");
      await settleKeys(page);
      assert.equal(await shownFile(page), "one.md", "nothing older than the first file");
      await clickLink(page, "Two");
      await waitForFile(page, "two.md");
      await page.keyboard.press("Control+I");
      await settleKeys(page);
      assert.equal(await shownFile(page), "two.md", "nothing newer than the last file");
    });
  },

  // MG-HISTORY-05: browser Back moves the position without adding a history entry.
  async browserBack(page) {
    await withHistory(async (viewer) => {
      await openBehaviourFile(page, viewer, "one.md");
      await clickLink(page, "Two");
      await waitForFile(page, "two.md");
      await page.goBack();
      await waitForFile(page, "one.md");
      await page.keyboard.press("Control+I");
      await waitForFile(page, "two.md");
      assert.equal(await shownFile(page), "two.md");
    });
  },

  // MG-HISTORY-03: going back and then opening a file drops the forward files.
  async dropsForward(page) {
    await withHistory(async (viewer) => {
      await openBehaviourFile(page, viewer, "one.md");
      await clickLink(page, "Two");
      await waitForFile(page, "two.md");
      await page.keyboard.press("Control+O");
      await waitForFile(page, "one.md");
      await clickLink(page, "Three");
      await waitForFile(page, "three.md");
      await page.keyboard.press("Control+I");
      await settleKeys(page);
      assert.equal(await shownFile(page), "three.md");
    });
  },

  // MG-HISTORY-01: Ctrl+I goes forward again after going back.
  async forward(page) {
    await withHistory(async (viewer) => {
      await openBehaviourFile(page, viewer, "one.md");
      await clickLink(page, "Two");
      await waitForFile(page, "two.md");
      await page.keyboard.press("Control+O");
      await waitForFile(page, "one.md");
      await page.keyboard.press("Control+I");
      await waitForFile(page, "two.md");
      assert.equal(await shownFile(page), "two.md");
    });
  },

  // MG-HISTORY-07: Ctrl+O and Ctrl+I do nothing in the finder, a text field, or with another modifier.
  async ignoredKeys(page) {
    await withHistory(async (viewer) => {
      await openBehaviourFile(page, viewer, "one.md");
      await clickLink(page, "Two");
      await waitForFile(page, "two.md");
      await page.locator("#search-files").click();
      await page.locator("#file-finder[open]").waitFor();
      await page.keyboard.press("Control+O");
      await settleKeys(page);
      assert.equal(await shownFile(page), "two.md", "the finder is open");
      await page.keyboard.press("Escape");
      await page.evaluate(() => {
        const field = document.createElement("textarea");
        field.id = "behaviour-history-field";
        document.body.append(field);
        field.focus();
      });
      await page.keyboard.press("Control+O");
      await settleKeys(page);
      assert.equal(await shownFile(page), "two.md", "a text field has focus");
      await page.evaluate(() => {
        const field = document.querySelector("#behaviour-history-field");
        if (!field) {
          throw new Error("Expected the history input");
        }
        field.remove();
        const active = document.activeElement;
        if (active instanceof HTMLElement) {
          active.blur();
        }
      });
      await inOrder(["Control+Shift+O", "Control+Alt+O", "Meta+O"], async (key) => {
        await page.keyboard.press(key);
        await settleKeys(page);
        assert.equal(await shownFile(page), "two.md", key);
      });
    });
  },

  // MG-HISTORY-08: on macOS Ctrl+O still goes back through the history.
  async macBack(page) {
    await withHistory(async (viewer) => {
      const mac = await page.context().newPage();
      try {
        await mac.addInitScript(() => {
          Object.defineProperty(Navigator.prototype, "platform", {
            get: () => "MacIntel",
          });
        });
        await openBehaviourFile(mac, viewer, "one.md");
        await clickLink(mac, "Two");
        await waitForFile(mac, "two.md");
        await mac.keyboard.press("Control+O");
        await waitForFile(mac, "one.md");
        assert.equal(await shownFile(mac), "one.md");
      } finally {
        await mac.close();
      }
    });
  },

  // MG-HISTORY-09: keys inside a focused PDF pane do not reach the viewer, which keeps the PDF shown.
  async pdfPane(page) {
    await withHistory(async (viewer) => {
      await openBehaviourFile(page, viewer, "one.md");
      await clickLink(page, "Report");
      await waitForFile(page, "report.pdf");
      await page.locator("iframe").focus();
      assert.equal(await page.evaluate(() => document.activeElement?.tagName), "IFRAME");
      await page.keyboard.press("Control+O");
      await settleKeys(page);
      assert.equal(await shownFile(page), "report.pdf");
      await page.locator(".file-title").click();
      await page.keyboard.press("Control+O");
      await waitForFile(page, "one.md");
    });
  },

  // MG-HISTORY-06: a reload starts a new history, so Ctrl+O and Ctrl+I find nothing to walk.
  async reloadStartsNew(page) {
    await withHistory(async (viewer) => {
      await openBehaviourFile(page, viewer, "one.md");
      await clickLink(page, "Two");
      await waitForFile(page, "two.md");
      await page.reload();
      await waitForFile(page, "two.md");
      await page.keyboard.press("Control+O");
      await settleKeys(page);
      assert.equal(await shownFile(page), "two.md");
      await page.keyboard.press("Control+I");
      await settleKeys(page);
      assert.equal(await shownFile(page), "two.md");
    });
  },

  // MG-HISTORY-02: reopening the current file adds nothing to the history.
  async reopenCurrent(page) {
    await withHistory(async (viewer) => {
      await openBehaviourFile(page, viewer, "one.md");
      await clickLink(page, "Two");
      await waitForFile(page, "two.md");
      await clickLink(page, "Again");
      await page.keyboard.press("Control+O");
      await waitForFile(page, "one.md");
      assert.equal(await shownFile(page), "one.md");
    });
  },

  // MG-HISTORY-04: a file that no longer opens is skipped and removed from the history.
  async skipsUnavailable(page) {
    await withHistory(async (viewer) => {
      await openBehaviourFile(page, viewer, "one.md");
      await clickLink(page, "Two");
      await waitForFile(page, "two.md");
      await clickLink(page, "Three");
      await waitForFile(page, "three.md");
      await viewer.remove("two.md");
      await page.keyboard.press("Control+O");
      await waitForFile(page, "one.md");
      assert.equal(await shownFile(page), "one.md");
    });
  },
};
