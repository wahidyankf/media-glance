import nodePath from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";
import { expect, test } from "@playwright/test";
import { mediaFitReady } from "./journey.mjs";
import { createFixture } from "./process.mjs";
import { inOrder } from "./in-order.mjs";

/** @import { APIRequestContext, Browser, BrowserContext, Page } from "@playwright/test" */

const EXPECTED_HTTP_OK = 200;
const EXPECTED_FONT_FACE_COUNT = 4;
const SIDEBAR_DRAG_DISTANCE_PX = 50;
const EXPECTED_DRAGGED_SIDEBAR_PX = 322;
const EXPECTED_DEFAULT_SIDEBAR_PX = 272;
const SIDEBAR_DRAG_START_PX = 272;

const behaviourCurrent = "zz-selected/nested/current.md";

// These journeys keep the initial stream refresh from changing their observed scroll state.
function suppressInitialOpen() {
  const Source = globalThis.EventSource;
  globalThis.EventSource = class extends Source {
    /**
     * @param {string} type
     * @param {unknown} listener
     * @param {boolean | AddEventListenerOptions} [options]
     */
    addEventListener(type, listener, options) {
      if (type === "open") {
        return;
      }
      /** @type {unknown} */
      const add = Reflect.get(Source.prototype, "addEventListener");
      if (typeof add !== "function") {
        throw new TypeError("Expected native event registration");
      }
      Reflect.apply(add, this, [type, listener, options]);
    }
  };
}

/**
 * @param {APIRequestContext} request
 * @returns {Promise<{viewer: URL, close: () => Promise<void>}>} The owned browser session.
 */
async function behaviourSession(request) {
  const fixture = createFixture(nodePath.resolve("build/media-glance"));
  let ready;
  try {
    ready = await fixture.ready;
  } catch (error) {
    await fixture.stop();
    throw error;
  }
  const response = await request.get(new URL("info", ready.fixtureUrl).href);
  /** @type {unknown} */
  const info = await response.json();
  if (typeof info !== "object" || info === null || !("viewerUrl" in info) || typeof info.viewerUrl !== "string") {
    await fixture.stop();
    throw new TypeError("Expected viewer URL in fixture information");
  }
  return {
    async close() {
      const stopped = await fixture.stop();
      expect(stopped.code, stopped.stderr).toBe(0);
      expect(stopped.cleanup?.cleanup).toBe("complete");
    },
    viewer: new URL(info.viewerUrl),
  };
}

/**
 * @param {Pick<Awaited<ReturnType<typeof behaviourSession>>, "viewer">} session
 * @param {string | null} file
 * @param {string} hash
 * @returns {string} The selected file address.
 */
function behaviourAt(session, file, hash = "") {
  const url = new URL(session.viewer.href);
  if (file === null) {
    url.searchParams.delete("file");
  } else {
    url.searchParams.set("file", file);
  }
  url.hash = hash;
  return url.href;
}

/**
 * @param {APIRequestContext} request
 * @param {Pick<Awaited<ReturnType<typeof behaviourSession>>, "viewer">} session
 * @returns {Promise<string>} The workspace root path.
 */
async function behaviourRoot(request, session) {
  const response = await request.get(new URL("api/info", session.viewer).href);
  /** @type {unknown} */
  const info = await response.json();
  if (typeof info !== "object" || info === null || !("root" in info) || typeof info.root !== "string") {
    throw new Error("Expected workspace root in viewer information");
  }
  return info.root;
}

/**
 * @param {string} color
 * @returns {{red: number, green: number, blue: number}} The RGB colour components.
 */
function behaviourRgb(color) {
  const values = color.match(/\d+/gu);
  if (!values) {
    throw new Error("Expected RGB components");
  }
  const [red, green, blue] = values.map(Number);
  if (red === undefined || green === undefined || blue === undefined) {
    throw new Error("Expected three RGB components");
  }
  return { blue, green, red };
}

/**
 * @param {Page} page
 * @returns {Promise<number>} The sidebar width.
 */
function behaviourNavWidth(page) {
  return page.locator("#sidebar").evaluate((element) => element.getBoundingClientRect().width);
}

/**
 * @param {Page} page
 * @param {number} distance
 */
async function behaviourDrag(page, distance) {
  const box = await page.locator("#sidebar-resizer").boundingBox();
  if (!box) {
    throw new Error("Expected a visible sidebar resizer");
  }
  const midpointDivisor = 2;
  const x = box.x + box.width / midpointDivisor;
  const y = box.y + box.height / midpointDivisor;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + distance, y, { steps: 5 });
  await page.mouse.up();
}

/**
 * @param {Browser} browser
 * @param {"light" | "dark" | "no-preference"} colorScheme
 * @param {{storage?: [string, string]}} options
 * @returns {Promise<{context: BrowserContext, page: Page}>} The configured browser context and page.
 */
async function behaviourScheme(browser, colorScheme, options = {}) {
  const context = await browser.newContext({ colorScheme });
  const page = await context.newPage();
  if (options.storage) {
    await page.addInitScript((entry) => {
      if (!globalThis.sessionStorage.getItem("behaviour-seeded")) {
        globalThis.localStorage.setItem(entry[0], entry[1]);
        globalThis.sessionStorage.setItem("behaviour-seeded", "1");
      }
    }, options.storage);
  }
  return { context, page };
}

test("viewer information requires a string workspace root", async ({ request }) => {
  let body = '{"root":"/synthetic/workspace"}';
  const server = createServer((_request, response) => {
    response.setHeader("content-type", "application/json");
    response.end(body);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Expected a TCP listener");
  }
  const session = { viewer: new URL(`http://127.0.0.1:${address.port}/`) };
  try {
    expect(await behaviourRoot(request, session)).toBe("/synthetic/workspace");
    body = '{"root":42}';
    await expect(behaviourRoot(request, session)).rejects.toThrow("Expected workspace root");
  } finally {
    server.close();
    await once(server, "close");
  }
});

// @scenario specs/behaviours/viewer-shell.feature: The page title names the workspace folder after the first load
test("behaviour viewer shell: the page title names the workspace folder after the first load", async ({
  page,
  request,
}) => {
  const session = await behaviourSession(request);
  try {
    await page.goto(behaviourAt(session, behaviourCurrent));
    await expect(page.locator("#panel .file-title")).toHaveText(behaviourCurrent);
    const root = await behaviourRoot(request, session);
    await expect(page).toHaveTitle(`${root.split("/").at(-1)} · Workspace media`);
  } finally {
    await session.close();
  }
});

// @scenario specs/behaviours/viewer-shell.feature: The header shows the folder name and not the full path
test("behaviour viewer shell: the header shows the folder name and not the full path", async ({ page, request }) => {
  const session = await behaviourSession(request);
  try {
    await page.goto(behaviourAt(session, behaviourCurrent));
    await expect(page.locator("#panel .file-title")).toHaveText(behaviourCurrent);
    const root = await behaviourRoot(request, session);
    await expect(page.locator("#workspace")).toHaveText(root.slice(root.lastIndexOf("/") + 1));
    const header = await page.locator("header").evaluate((element) => element.textContent);
    expect(header).not.toContain(root);
  } finally {
    await session.close();
  }
});

// @scenario specs/behaviours/viewer-shell.feature: The status reads the connection state of the page
test("behaviour viewer shell: the status reads Connecting before the stream opens and Live after it opens", async ({
  browser,
  page,
  request,
}) => {
  const session = await behaviourSession(request);
  try {
    const held = await browser.newContext();
    const heldPage = await held.newPage();
    await heldPage.addInitScript(suppressInitialOpen);
    await heldPage.goto(behaviourAt(session, behaviourCurrent));
    await expect(heldPage.locator("#panel .file-title")).toHaveText(behaviourCurrent);
    await expect(heldPage.locator("#status")).toHaveText("Connecting…");
    await held.close();

    await page.goto(behaviourAt(session, behaviourCurrent));
    await expect(page.locator("#status")).toHaveText("Live");
  } finally {
    await session.close();
  }
});

// @scenario specs/behaviours/viewer-shell.feature: The status reads Unavailable when the workspace info cannot be loaded
test("behaviour viewer shell: the status reads Unavailable and the panel shows the failure in red", async ({
  page,
  request,
}) => {
  const session = await behaviourSession(request);
  try {
    await page.route("**/api/info", (route) =>
      route.fulfill({
        body: "workspace info failed",
        contentType: "text/plain",
        status: 500,
      })
    );
    await page.goto(behaviourAt(session, behaviourCurrent));
    await expect(page.locator("#status")).toHaveText("Unavailable");
    const failure = page.locator("#panel .error");
    await expect(failure).toHaveText("workspace info failed");
    const { red, green, blue } = behaviourRgb(await failure.evaluate((element) => getComputedStyle(element).color));
    expect(red).toBeGreaterThan(green);
    expect(red).toBeGreaterThan(blue);
  } finally {
    await session.close();
  }
});

// @scenario specs/behaviours/viewer-shell.feature: With no file open the panel asks the reader to choose one
test("behaviour viewer shell: with no file open the panel reads Choose a file from the sidebar.", async ({
  page,
  request,
}) => {
  const session = await behaviourSession(request);
  try {
    await page.goto(behaviourAt(session, null));
    await expect(page.locator("#panel")).toHaveText("Choose a file from the sidebar.");
  } finally {
    await session.close();
  }
});

// @scenario specs/behaviours/viewer-shell.feature: A file view starts with the file path as its title line
test("behaviour viewer shell: a file view starts with its path as the title line", async ({ page, request }) => {
  const session = await behaviourSession(request);
  try {
    await page.goto(behaviourAt(session, "zz-selected/nested/second.md"));
    const first = page.locator("#panel .document > :first-child");
    await expect(first).toHaveText("zz-selected/nested/second.md");
    await expect(first).toHaveClass("file-title");
  } finally {
    await session.close();
  }
});

// @scenario specs/behaviours/viewer-shell.feature: A file view ends with a Download file link
test("behaviour viewer shell: a file view ends with a Download file link that fetches the file as a download", async ({
  page,
  request,
}) => {
  const session = await behaviourSession(request);
  try {
    await page.goto(behaviourAt(session, "zz-selected/nested/second.md"));
    const last = page.locator("#panel .document > :last-child");
    await expect(last).toHaveText("Download file");
    const href = await last.getAttribute("href");
    if (href === null) {
      throw new Error("Expected download link address");
    }
    const response = await request.get(new URL(href, page.url()).href);
    expect(response.status()).toBe(EXPECTED_HTTP_OK);
    expect(response.headers()["content-disposition"]).toMatch(/^attachment/u);
  } finally {
    await session.close();
  }
});

// @scenario specs/behaviours/viewer-shell.feature: A failed file request shows the server message as red error text
test("behaviour viewer shell: a failed file request shows the server message in red", async ({ page, request }) => {
  const session = await behaviourSession(request);
  try {
    await page.goto(behaviourAt(session, "missing.md"));
    const failure = page.locator("#panel .document > .error");
    await expect(failure).toHaveText("file is unavailable");
    const { red, green, blue } = behaviourRgb(await failure.evaluate((element) => getComputedStyle(element).color));
    expect(red).toBeGreaterThan(green);
    expect(red).toBeGreaterThan(blue);
  } finally {
    await session.close();
  }
});

// @scenario specs/behaviours/viewer-shell.feature: A page address names a file and a heading and opens the file at that heading
test("behaviour viewer shell: a page address opens its file and scrolls the panel to the heading named by the fragment", async ({
  page,
  request,
}) => {
  const session = await behaviourSession(request);
  try {
    await page.goto(behaviourAt(session, behaviourCurrent));
    const heading = page.locator("#panel article h2", {
      hasText: "Section 12",
    });
    const id = await heading.getAttribute("id");
    expect(id).toBeTruthy();
    const anchored = await page.context().newPage();
    // The live refresh that runs when the stream opens can restore an older
    // document scroll after the anchor, so this journey leaves the stream's
    // open listener out, as the sidebar journey in viewer.spec.mjs does.
    await anchored.addInitScript(suppressInitialOpen);
    await anchored.goto(behaviourAt(session, behaviourCurrent, `#${id}`));
    await expect(anchored.locator("#panel .file-title")).toHaveText(behaviourCurrent);
    const target = anchored.locator(`[id="${id}"]`);
    await expect.poll(() => anchored.locator("#panel").evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    const panel = await anchored.locator("#panel").boundingBox();
    const targetBox = await target.boundingBox();
    if (panel === null || targetBox === null) {
      throw new Error("Expected visible panel and target");
    }
    expect(targetBox.y).toBeGreaterThanOrEqual(panel.y - 1);
    expect(targetBox.y).toBeLessThan(panel.y + panel.height);
  } finally {
    await session.close();
  }
});

// @scenario specs/behaviours/viewer-shell.feature: The viewer loads its four font families from its own address
test("behaviour viewer shell: every font face the page uses is served from the viewer's own address", async ({
  page,
  request,
}) => {
  const session = await behaviourSession(request);
  /** @type {import("@playwright/test").Response[]} */
  const faces = [];
  page.on("response", (response) => {
    if (response.url().endsWith(".woff2")) {
      faces.push(response);
    }
  });
  try {
    await page.goto(behaviourAt(session, behaviourCurrent));
    await expect(page.locator("#panel .file-title")).toHaveText(behaviourCurrent);
    await page.evaluate(async () => {
      await inOrder(
        ['16px "Source Serif 4"', '16px "Source Sans 3"', '16px "Source Code Pro"', '16px "STIX Two Math"'],
        async (face) => {
          await globalThis.document.fonts.load(face);
        }
      );
    });
    await expect.poll(() => faces.length).toBeGreaterThanOrEqual(EXPECTED_FONT_FACE_COUNT);
    for (const face of faces) {
      expect(new URL(face.url()).origin).toBe(session.viewer.origin);
      expect(face.status()).toBe(EXPECTED_HTTP_OK);
    }
  } finally {
    await session.close();
  }
});

// @scenario specs/behaviours/viewer-shell.feature: The document column stops at 123 characters without changing text size
test("behaviour viewer shell: the document column is at most 123 characters wide and the text size does not change", async ({
  page,
  request,
}) => {
  const session = await behaviourSession(request);
  try {
    const measure = () =>
      page.evaluate(() => {
        const probe = globalThis.document.createElement("div");
        const characterSampleCount = 100;
        probe.style.width = `${characterSampleCount}ch`;
        globalThis.document.body.append(probe);
        const ch = probe.getBoundingClientRect().width / characterSampleCount;
        probe.remove();
        const documentColumn = globalThis.document.querySelector("#panel .document");
        const paragraph = globalThis.document.querySelector("#panel article p");
        if (!documentColumn || !paragraph) {
          throw new Error("Expected document column and paragraph");
        }
        const column = documentColumn.getBoundingClientRect().width;
        const text = globalThis.getComputedStyle(paragraph).fontSize;
        return { ch, column, text };
      });
    await page.setViewportSize({ height: 900, width: 1600 });
    await page.goto(behaviourAt(session, "zz-selected/nested/second.md"));
    await expect(page.locator("#panel .file-title")).toHaveText("zz-selected/nested/second.md");
    const wide = await measure();
    const maximumDocumentCharacters = 123;
    expect(wide.column).toBeLessThanOrEqual(maximumDocumentCharacters * wide.ch + 1);
    await page.setViewportSize({ height: 900, width: 900 });
    await page.reload();
    await expect(page.locator("#panel .file-title")).toHaveText("zz-selected/nested/second.md");
    const narrow = await measure();
    expect(narrow.column).toBeLessThan(wide.column);
    expect(narrow.text).toBe(wide.text);
  } finally {
    await session.close();
  }
});

// @scenario specs/behaviours/viewer-shell.feature: Media fitting and diagram drawing wait until the fonts have loaded
test("behaviour viewer shell: media fitting and diagram drawing wait until the fonts have loaded", async ({
  page,
  request,
}) => {
  const session = await behaviourSession(request);
  /** @type {PromiseWithResolvers<void>} */
  const { promise: gate, resolve: release } = Promise.withResolvers();
  try {
    await page.route("**/*.woff2", async (route) => {
      await gate;
      await route.continue();
    });
    await page.goto(behaviourAt(session, behaviourCurrent), {
      waitUntil: "commit",
    });
    await expect(page.locator("#panel .file-title")).toHaveText(behaviourCurrent);
    const blockedFontObservationMs = 500;
    await page.evaluate(
      (duration) =>
        new Promise((resolve) => {
          setTimeout(resolve, duration);
        }),
      blockedFontObservationMs
    );
    await expect(page.locator("#panel .media-viewer")).toHaveCount(0);
    await expect(page.locator("#panel .mermaid svg")).toHaveCount(0);
    release();
    await expect.poll(() => page.evaluate(mediaFitReady, {})).toBeTruthy();
    await expect(page.locator("#panel .mermaid svg")).not.toHaveCount(0);
  } finally {
    release();
    await session.close();
  }
});

// @scenario specs/behaviours/explorer-sidebar.feature: A folder shows its contents when the reader first expands it
test("behaviour explorer sidebar: a folder lists its contents when the reader first expands it", async ({
  page,
  request,
}) => {
  const session = await behaviourSession(request);
  try {
    await page.goto(behaviourAt(session, behaviourCurrent));
    const folder = page.locator("#tree button.folder", {
      hasText: "a000-directory",
    });
    await expect(folder).toHaveAttribute("aria-expanded", "false");
    await folder.click();
    await expect(page.locator("#tree .children button", { hasText: "README.md" })).toBeVisible();
  } finally {
    await session.close();
  }
});

// @scenario specs/behaviours/explorer-sidebar.feature: Clicking a file opens it and marks it as the current page
test("behaviour explorer sidebar: clicking a file opens it and marks it as the current page", async ({
  page,
  request,
}) => {
  const session = await behaviourSession(request);
  try {
    await page.goto(behaviourAt(session, behaviourCurrent));
    await page.locator("#tree button", { hasText: /^hello\.py$/u }).click();
    await expect(page.locator("#panel .file-title")).toHaveText("zz-selected/nested/hello.py");
    await expect(page.locator('#tree [aria-current="page"]')).toHaveText("hello.py");
  } finally {
    await session.close();
  }
});

// @scenario specs/behaviours/explorer-sidebar.feature: Opening a file expands its folders and scrolls it into view
test("behaviour explorer sidebar: opening a file expands its folders and scrolls it into view", async ({
  page,
  request,
}) => {
  const session = await behaviourSession(request);
  try {
    await page.goto(behaviourAt(session, behaviourCurrent));
    await expect(page.locator("#tree button.folder", { hasText: "zz-selected" })).toHaveAttribute(
      "aria-expanded",
      "true"
    );
    await expect(page.locator("#tree button.folder", { hasText: /^nested$/u })).toHaveAttribute(
      "aria-expanded",
      "true"
    );
    const current = page.locator('#tree [aria-current="page"]');
    await expect(current).toBeVisible();
    await expect
      .poll(async () => {
        const nav = await page.locator("#sidebar").boundingBox();
        const box = await current.boundingBox();
        return nav !== null && box !== null && box.y >= nav.y && box.y + box.height <= nav.y + nav.height;
      })
      .toBe(true);
  } finally {
    await session.close();
  }
});

// @scenario specs/behaviours/explorer-sidebar.feature: The sidebar shortcut uses Cmd on macOS and Ctrl on other platforms
test.describe("behaviour explorer sidebar: the shortcut uses Cmd on macOS and Ctrl on other platforms", () => {
  const rows = [
    { keys: "Control+b", platform: "Linux x86_64", result: "collapsed" },
    { keys: "Control+b", platform: "Win32", result: "collapsed" },
    { keys: "Meta+b", platform: "MacIntel", result: "collapsed" },
    { keys: "Control+b", platform: "MacIntel", result: "shown" },
  ];
  for (const row of rows) {
    test(`${row.platform}: ${row.keys} gives ${row.result}`, async ({ browser, request }) => {
      const session = await behaviourSession(request);
      try {
        const context = await browser.newContext();
        const page = await context.newPage();
        await page.addInitScript((platform) => {
          Object.defineProperty(globalThis.navigator, "platform", {
            get: () => platform,
          });
        }, row.platform);
        await page.goto(behaviourAt(session, behaviourCurrent));
        await expect(page.locator("#panel .file-title")).toHaveText(behaviourCurrent);
        await page.keyboard.press(row.keys);
        await expect(page.locator(".layout")).toHaveAttribute("data-sidebar", row.result);
        await context.close();
      } finally {
        await session.close();
      }
    });
  }
});

// @scenario specs/behaviours/explorer-sidebar.feature: The sidebar shortcut does nothing in these situations
test("behaviour explorer sidebar: the shortcut leaves the sidebar shown in the finder, in text fields, and with Alt or Shift", async ({
  page,
  request,
}) => {
  const session = await behaviourSession(request);
  try {
    await page.goto(behaviourAt(session, behaviourCurrent));
    await expect(page.locator("#panel .file-title")).toHaveText(behaviourCurrent);
    const layout = page.locator(".layout");
    await page.keyboard.press("Control+k");
    await expect(page.locator("#file-finder")).toBeVisible();
    await page.keyboard.press("Control+b");
    await expect(layout).toHaveAttribute("data-sidebar", "shown");
    await page.keyboard.press("Escape");
    await page.evaluate(() => {
      const input = globalThis.document.createElement("input");
      input.id = "behaviour-typing";
      globalThis.document.body.append(input);
      input.focus();
    });
    await page.keyboard.press("Control+b");
    await expect(layout).toHaveAttribute("data-sidebar", "shown");
    await page.evaluate(() => {
      const input = globalThis.document.querySelector("#behaviour-typing");
      if (!input) {
        throw new Error("Expected typing fixture");
      }
      input.remove();
    });
    await page.locator("#panel").click();
    await page.keyboard.press("Control+Alt+b");
    await expect(layout).toHaveAttribute("data-sidebar", "shown");
    await page.keyboard.press("Control+Shift+b");
    await expect(layout).toHaveAttribute("data-sidebar", "shown");
  } finally {
    await session.close();
  }
});

// @scenario specs/behaviours/explorer-sidebar.feature: The header button names the next action and reports the sidebar state
test("behaviour explorer sidebar: the header button reads Hide or Show sidebar and reports aria-expanded", async ({
  page,
  request,
}) => {
  const session = await behaviourSession(request);
  try {
    await page.goto(behaviourAt(session, behaviourCurrent));
    const toggle = page.getByRole("button", {
      exact: true,
      name: "Hide sidebar",
    });
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await toggle.click();
    const shown = page.getByRole("button", {
      exact: true,
      name: "Show sidebar",
    });
    await expect(shown).toHaveAttribute("aria-expanded", "false");
  } finally {
    await session.close();
  }
});

// @scenario specs/behaviours/explorer-sidebar.feature: A hidden sidebar stays hidden after the page reloads
test("behaviour explorer sidebar: a hidden sidebar stays hidden after the page reloads", async ({ page, request }) => {
  const session = await behaviourSession(request);
  try {
    await page.goto(behaviourAt(session, behaviourCurrent));
    await page.getByRole("button", { exact: true, name: "Hide sidebar" }).click();
    await expect(page.locator(".layout")).toHaveAttribute("data-sidebar", "collapsed");
    await page.reload();
    await expect(page.locator(".layout")).toHaveAttribute("data-sidebar", "collapsed");
  } finally {
    await session.close();
  }
});

// @scenario specs/behaviours/explorer-sidebar.feature: Dragging the right edge of the sidebar changes its width
test("behaviour explorer sidebar: dragging the right edge 50 pixels in a 1200 pixel window makes the sidebar 322 pixels wide", async ({
  page,
  request,
}) => {
  const session = await behaviourSession(request);
  try {
    await page.setViewportSize({ height: 800, width: 1200 });
    await page.goto(behaviourAt(session, behaviourCurrent));
    await expect(page.locator("#panel .file-title")).toHaveText(behaviourCurrent);
    await behaviourDrag(page, SIDEBAR_DRAG_DISTANCE_PX);
    await expect(page.locator("#sidebar-resizer")).toHaveAttribute("aria-valuenow", "322");
    await expect.poll(() => behaviourNavWidth(page)).toBeCloseTo(EXPECTED_DRAGGED_SIDEBAR_PX, 0);
  } finally {
    await session.close();
  }
});

// @scenario specs/behaviours/explorer-sidebar.feature: Double-clicking the right edge restores the default width
test("behaviour explorer sidebar: double-clicking the right edge restores the 272 pixel default width", async ({
  page,
  request,
}) => {
  const session = await behaviourSession(request);
  try {
    await page.setViewportSize({ height: 800, width: 1200 });
    await page.goto(behaviourAt(session, behaviourCurrent));
    await expect(page.locator("#panel .file-title")).toHaveText(behaviourCurrent);
    await behaviourDrag(page, SIDEBAR_DRAG_DISTANCE_PX);
    await expect.poll(() => behaviourNavWidth(page)).toBeCloseTo(EXPECTED_DRAGGED_SIDEBAR_PX, 0);
    await page.locator("#sidebar-resizer").dblclick();
    await expect(page.locator("#sidebar-resizer")).toHaveAttribute("aria-valuenow", "272");
    await expect.poll(() => behaviourNavWidth(page)).toBeCloseTo(EXPECTED_DEFAULT_SIDEBAR_PX, 0);
  } finally {
    await session.close();
  }
});

// @scenario specs/behaviours/explorer-sidebar.feature: The sidebar width stays between 176 and the smaller of 640 pixels or 60 percent of the window
test.describe("behaviour explorer sidebar: the width stops at 176 pixels and at the smaller of 640 pixels or 60 percent of the window", () => {
  const rows = [
    { target: 900, width: 640, window: 1200 },
    { target: 900, width: 480, window: 800 },
    { target: 50, width: 176, window: 800 },
  ];
  for (const row of rows) {
    test(`window ${row.window}, target ${row.target} gives ${row.width}`, async ({ browser, request }) => {
      const session = await behaviourSession(request);
      try {
        const context = await browser.newContext();
        const page = await context.newPage();
        await page.setViewportSize({ height: 800, width: row.window });
        await page.goto(behaviourAt(session, behaviourCurrent));
        await expect(page.locator("#panel .file-title")).toHaveText(behaviourCurrent);
        await behaviourDrag(page, row.target - SIDEBAR_DRAG_START_PX);
        await expect.poll(() => behaviourNavWidth(page)).toBeCloseTo(row.width, 0);
        await context.close();
      } finally {
        await session.close();
      }
    });
  }
});

// @scenario specs/behaviours/explorer-sidebar.feature: The default sidebar width is 17rem and 11rem in a window 700 pixels wide or narrower
test.describe("behaviour explorer sidebar: the default width is 272 pixels, or 176 pixels in a window 700 pixels wide or narrower", () => {
  const rows = [
    { width: 272, window: 1200 },
    { width: 272, window: 701 },
    { width: 176, window: 700 },
  ];
  for (const row of rows) {
    test(`window ${row.window} gives ${row.width}`, async ({ page, request }) => {
      const session = await behaviourSession(request);
      try {
        await page.setViewportSize({ height: 800, width: row.window });
        await page.goto(behaviourAt(session, behaviourCurrent));
        await expect(page.locator("#panel .file-title")).toHaveText(behaviourCurrent);
        await expect.poll(() => behaviourNavWidth(page)).toBeCloseTo(row.width, 0);
      } finally {
        await session.close();
      }
    });
  }
});

// @scenario specs/behaviours/explorer-sidebar.feature: The arrow Home and End keys resize the sidebar from its right edge
test.describe("behaviour explorer sidebar: the arrow, Shift, Home and End keys resize the sidebar from its right edge", () => {
  const rows = [
    { key: "ArrowRight", width: 288 },
    { key: "ArrowLeft", width: 256 },
    { key: "Shift+ArrowRight", width: 336 },
    { key: "Shift+ArrowLeft", width: 208 },
    { key: "Home", width: 176 },
    { key: "End", width: 640 },
  ];
  for (const row of rows) {
    test(`${row.key} gives ${row.width}`, async ({ browser, request }) => {
      const session = await behaviourSession(request);
      try {
        const context = await browser.newContext();
        const page = await context.newPage();
        await page.setViewportSize({ height: 800, width: 1200 });
        await page.goto(behaviourAt(session, behaviourCurrent));
        await expect(page.locator("#panel .file-title")).toHaveText(behaviourCurrent);
        await page.locator("#sidebar-resizer").focus();
        await page.keyboard.press(row.key);
        await expect(page.locator("#sidebar-resizer")).toHaveAttribute("aria-valuenow", String(row.width));
        await expect.poll(() => behaviourNavWidth(page)).toBeCloseTo(row.width, 0);
        await context.close();
      } finally {
        await session.close();
      }
    });
  }
});

// @scenario specs/behaviours/explorer-sidebar.feature: A chosen sidebar width is kept after the page reloads
test("behaviour explorer sidebar: a dragged width of 322 pixels is kept after the page reloads", async ({
  page,
  request,
}) => {
  const session = await behaviourSession(request);
  try {
    await page.setViewportSize({ height: 800, width: 1200 });
    await page.goto(behaviourAt(session, behaviourCurrent));
    await expect(page.locator("#panel .file-title")).toHaveText(behaviourCurrent);
    await behaviourDrag(page, SIDEBAR_DRAG_DISTANCE_PX);
    await expect.poll(() => behaviourNavWidth(page)).toBeCloseTo(EXPECTED_DRAGGED_SIDEBAR_PX, 0);
    await page.reload();
    await expect(page.locator("#sidebar-resizer")).toHaveAttribute("aria-valuenow", "322");
    await expect.poll(() => behaviourNavWidth(page)).toBeCloseTo(EXPECTED_DRAGGED_SIDEBAR_PX, 0);
  } finally {
    await session.close();
  }
});

// @scenario specs/behaviours/explorer-sidebar.feature: A saved sidebar width that is not a plain number is ignored
test("behaviour explorer sidebar: a saved width that is not a plain number is ignored and the 272 pixel default is used", async ({
  page,
  request,
}) => {
  const session = await behaviourSession(request);
  try {
    await page.setViewportSize({ height: 800, width: 1200 });
    await page.goto(behaviourAt(session, behaviourCurrent));
    await expect(page.locator("#panel .file-title")).toHaveText(behaviourCurrent);
    await inOrder(["wide", "12px", "16rem"], async (saved) => {
      await page.evaluate((value) => globalThis.localStorage.setItem("media-glance.sidebar-width", value), saved);
      await page.reload();
      await expect(page.locator("#sidebar-resizer")).toHaveAttribute("aria-valuenow", "272");
      await expect.poll(() => behaviourNavWidth(page)).toBeCloseTo(EXPECTED_DEFAULT_SIDEBAR_PX, 0);
    });
  } finally {
    await session.close();
  }
});

// @scenario specs/behaviours/theme.feature: The page opens in the system mode when no choice is saved
test.describe("behaviour theme: the page opens in the system mode when no choice is saved", () => {
  /** @type {Array<"light" | "dark">} */
  const systems = ["light", "dark"];
  for (const system of systems) {
    test(`system ${system}`, async ({ browser, request }) => {
      const session = await behaviourSession(request);
      try {
        const { context, page } = await behaviourScheme(browser, system);
        await page.goto(behaviourAt(session, behaviourCurrent));
        await expect(page.locator("html")).toHaveAttribute("data-theme", system);
        await context.close();
      } finally {
        await session.close();
      }
    });
  }
});

// @scenario specs/behaviours/theme.feature: A saved light or dark choice overrides the system preference
test("behaviour theme: a saved light choice overrides a dark system preference", async ({ browser, request }) => {
  const session = await behaviourSession(request);
  try {
    const { context, page } = await behaviourScheme(browser, "dark");
    await page.goto(behaviourAt(session, behaviourCurrent));
    await page.evaluate(() => globalThis.localStorage.setItem("media-glance.theme", "light"));
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await context.close();
  } finally {
    await session.close();
  }
});

// @scenario specs/behaviours/theme.feature: An invalid saved theme value falls back to the system preference
test("behaviour theme: an invalid saved theme value falls back to a dark system preference", async ({
  browser,
  request,
}) => {
  const session = await behaviourSession(request);
  try {
    const { context, page } = await behaviourScheme(browser, "dark");
    await page.goto(behaviourAt(session, behaviourCurrent));
    await page.evaluate(() => globalThis.localStorage.setItem("media-glance.theme", "sepia"));
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await context.close();
  } finally {
    await session.close();
  }
});

// @scenario specs/behaviours/theme.feature: The header button names the mode it switches to
test.describe("behaviour theme: the header button names the mode it switches to", () => {
  /** @type {Array<{system: "light" | "dark", label: string}>} */
  const rows = [
    { label: "Dark mode", system: "light" },
    { label: "Light mode", system: "dark" },
  ];
  for (const row of rows) {
    test(`system ${row.system} gives ${row.label}`, async ({ browser, request }) => {
      const session = await behaviourSession(request);
      try {
        const { context, page } = await behaviourScheme(browser, row.system);
        await page.goto(behaviourAt(session, behaviourCurrent));
        await expect(page.locator("#theme-toggle")).toHaveText(row.label);
        await context.close();
      } finally {
        await session.close();
      }
    });
  }
});

// @scenario specs/behaviours/theme.feature: Clicking the theme button saves the choice for this origin
test("behaviour theme: clicking the theme button saves the choice and a reload opens in that mode", async ({
  browser,
  request,
}) => {
  const session = await behaviourSession(request);
  try {
    const { context, page } = await behaviourScheme(browser, "light");
    await page.goto(behaviourAt(session, behaviourCurrent));
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.locator("#theme-toggle").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await context.close();
  } finally {
    await session.close();
  }
});

// @scenario specs/behaviours/theme.feature: Switching the theme keeps the file, scroll position, zoom, pan and expanded view
test("behaviour theme: switching the theme keeps the file, both scroll positions, the image zoom and pan", async ({
  page,
  request,
}) => {
  const session = await behaviourSession(request);
  try {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto(behaviourAt(session, behaviourCurrent));
    await expect(page.locator("#panel .file-title")).toHaveText(behaviourCurrent);
    await expect.poll(() => page.evaluate(mediaFitReady, {})).toBeTruthy();
    const image = page
      .locator(".media-viewer")
      .filter({ has: page.locator("img") })
      .first();
    await image.getByRole("button", { name: /^Zoom in /u }).click();
    const zoom = await image.locator("output").textContent();
    if (zoom === null) {
      throw new Error("Expected image zoom text");
    }
    const viewport = image.locator(".media-viewport");
    await viewport.evaluate((element) => {
      element.scrollLeft = 30;
      element.scrollTop = 20;
    });
    await page.evaluate(() => {
      const panel = globalThis.document.querySelector("#panel");
      const nav = globalThis.document.querySelector("nav");
      if (!panel || !nav) {
        throw new Error("Expected panel and navigation");
      }
      panel.scrollTop = 120;
      nav.scrollTop = 80;
    });
    const positions = () =>
      page.evaluate(() => {
        const panel = globalThis.document.querySelector("#panel");
        const nav = globalThis.document.querySelector("nav");
        const mediaViewport = globalThis.document.querySelector(".media-viewport");
        if (!panel || !nav || !mediaViewport) {
          throw new Error("Expected panel, navigation, and viewport");
        }
        return {
          explorer: nav.scrollTop,
          left: mediaViewport.scrollLeft,
          panel: panel.scrollTop,
          top: mediaViewport.scrollTop,
        };
      });
    const before = await positions();
    const address = page.url();
    await page.locator("#theme-toggle").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect.poll(() => page.evaluate(mediaFitReady, {})).toBeTruthy();
    expect(page.url()).toBe(address);
    await expect(image.locator("output")).toHaveText(zoom);
    expect(await positions()).toEqual(before);
  } finally {
    await session.close();
  }
});

// @scenario specs/behaviours/theme.feature: Mermaid diagrams are redrawn in the colours of the new mode
test("behaviour theme: a Mermaid diagram is redrawn with the dark-mode text colour after the switch", async ({
  page,
  request,
}) => {
  const session = await behaviourSession(request);
  try {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto(behaviourAt(session, behaviourCurrent));
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await expect(page.locator(".mermaid svg").first()).toBeVisible();
    await page.locator("#theme-toggle").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect
      .poll(() =>
        page
          .locator(".mermaid svg .nodeLabel")
          .first()
          .evaluate((element) => getComputedStyle(element).color)
      )
      .toBe("rgb(224, 232, 242)");
  } finally {
    await session.close();
  }
});

// @scenario specs/behaviours/theme.feature: Images keep their own colours after a theme switch
test("behaviour theme: an image keeps its own colours and is not inverted after a theme switch", async ({
  page,
  request,
}) => {
  const session = await behaviourSession(request);
  /**
   * @param {import("@playwright/test").Locator} locator
   * @returns {Promise<number[]>} The image pixel RGB channels.
   */
  const pixel = (locator) =>
    locator.evaluate((image) => {
      if (!(image instanceof HTMLImageElement)) {
        throw new TypeError("Expected an image");
      }
      const canvas = globalThis.document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext("2d");
      if (!context) {
        throw new Error("Expected a 2D canvas context");
      }
      context.drawImage(image, 0, 0);
      const sampleOffsetPx = 10;
      const rgbChannels = 3;
      return [...context.getImageData(sampleOffsetPx, sampleOffsetPx, 1, 1).data.slice(0, rgbChannels)];
    });
  try {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto(behaviourAt(session, behaviourCurrent));
    const image = page.locator('#panel img[alt="Wide PNG"]');
    await expect
      .poll(() => image.evaluate((element) => element instanceof HTMLImageElement && element.complete))
      .toBe(true);
    const before = await pixel(image);
    await page.locator("#theme-toggle").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    const after = page.locator('#panel img[alt="Wide PNG"]');
    await expect
      .poll(() => after.evaluate((element) => element instanceof HTMLImageElement && element.complete))
      .toBe(true);
    expect(await after.evaluate((element) => getComputedStyle(element).filter)).toBe("none");
    expect(await pixel(after)).toEqual(before);
    const expectedRed = 35;
    const expectedGreen = 112;
    const expectedBlue = 187;
    expect(before).toEqual([expectedRed, expectedGreen, expectedBlue]);
  } finally {
    await session.close();
  }
});

// @scenario specs/behaviours/theme.feature: Syntax highlight colours switch with the theme
test("behaviour theme: syntax highlight colours change with the theme", async ({ page, request }) => {
  const session = await behaviourSession(request);
  try {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto(behaviourAt(session, "zz-selected/nested/hello.go"));
    const keyword = page.locator("pre.chroma code span").first();
    await expect(keyword).toBeVisible();
    const color = () => keyword.evaluate((element) => getComputedStyle(element).color);
    const light = await color();
    await page.locator("#theme-toggle").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect.poll(color).not.toBe(light);
  } finally {
    await session.close();
  }
});
