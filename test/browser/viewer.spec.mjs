import nodePath from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";
import { expect, test } from "@playwright/test";
import { captureMediaSnapshot, mediaFitReady, mediaViewerBrowserSpec, requireNativeMathML } from "./journey.mjs";
import { createFixture } from "./process.mjs";

const SIDEBAR_DRAG_INPUT_PX = 80;
const EXPECTED_SIDEBAR_DRAG_GROWTH_PX = 80;
const SIDEBAR_EDGE_PADDING_PX = 2;
const EXPECTED_MINIMUM_SIDEBAR_PX = 176;
const SIDEBAR_SECOND_DRAG_INPUT_PX = 124;
const EXPECTED_SECOND_SIDEBAR_PX = 300;
const FIXTURE_WATCHDOG_MS = 115_000;

const MIDPOINT_DIVISOR = 2;
const MAX_SIDEBAR_WIDTH_PX = 640;
const MAX_SIDEBAR_VIEWPORT_RATIO = 0.6;
const HTTP_OK = 200;
const EXPECTED_WEB_FONT_COUNT = 7;
const DIAGRAM_ZOOM_CLICKS = 5;

/** @import { Page } from "@playwright/test" */

/**
 * @param {Page} page
 * @param {string} fixtureUrl
 * @returns {Promise<{viewerUrl: string}>} The viewer address returned by the fixture controller.
 */
async function fixtureInfo(page, fixtureUrl) {
  const response = await page.request.get(new URL("info", fixtureUrl).href);
  /** @type {unknown} */
  const info = await response.json();
  if (typeof info !== "object" || info === null || !("viewerUrl" in info) || typeof info.viewerUrl !== "string") {
    throw new Error("Expected viewer URL in fixture information");
  }
  const address = new URL(info.viewerUrl);
  if (address.protocol !== "http:" || address.hostname !== "127.0.0.1") {
    throw new Error("Expected a loopback viewer URL");
  }
  return { viewerUrl: info.viewerUrl };
}

// These journeys observe the subscription but suppress the initial open refresh while they inspect scroll state.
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
        globalThis.liveSubscribed = true;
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

test("fixture information requires a loopback viewer URL", async ({ page }) => {
  let body = '{"viewerUrl":"http://127.0.0.1:57300/v/token/"}';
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
  const fixtureUrl = `http://127.0.0.1:${address.port}/`;
  try {
    const info = await fixtureInfo(page, fixtureUrl);
    expect(info.viewerUrl).toBe("http://127.0.0.1:57300/v/token/");
    body = '{"viewerUrl":42}';
    await expect(fixtureInfo(page, fixtureUrl)).rejects.toThrow("Expected viewer URL");
    body = '{"viewerUrl":"https://example.test/"}';
    await expect(fixtureInfo(page, fixtureUrl)).rejects.toThrow("Expected a loopback viewer URL");
  } finally {
    server.close();
    await once(server, "close");
  }
});

test("focused workspace media, external saves, zoom and lifecycle", async ({ page }) => {
  const fixture = createFixture(nodePath.resolve("build/media-glance"));
  const watchdog = setTimeout(() => fixture.child.kill("SIGTERM"), FIXTURE_WATCHDOG_MS);
  try {
    const ready = await fixture.ready;
    await page.goto(ready.fixtureUrl);
    const outcome = await mediaViewerBrowserSpec(page);
    expect(outcome.verdict).toBe("passed");
  } finally {
    clearTimeout(watchdog);
    const stopped = await fixture.stop();
    expect(stopped.code, stopped.stderr).toBe(0);
    expect(stopped.cleanup?.cleanup).toBe("complete");
  }
});

test("external Markdown links open safe new contexts while local navigation stays in the viewer", async ({
  page,
  context,
}) => {
  const fixture = createFixture(nodePath.resolve("build/media-glance"));
  /** @type {string[]} */
  const referrers = [];
  await context.route("https://example.test/**", async (route) => {
    referrers.push(route.request().headers().referer ?? "");
    await route.fulfill({
      body: "<!doctype html><title>External guide fixture</title><h1>External fixture</h1>",
      contentType: "text/html",
    });
  });
  try {
    const ready = await fixture.ready;
    const info = await fixtureInfo(page, ready.fixtureUrl);
    const address = new URL(info.viewerUrl);
    address.searchParams.set("file", "zz-selected/nested/links.md");
    await page.goto(address.href);
    const before = page.url();
    for (const selector of [
      'article a[href="https://example.test/guide"]',
      'article a[href="https://example.test/auto"]',
      '.media-canvas a[href="https://example.test/image"]',
    ]) {
      const link = page.locator(selector);
      await expect(link).toHaveAttribute("target", "_blank");
      await expect(link).toHaveAttribute("rel", "noopener noreferrer");
      const opened = context.waitForEvent("page");
      await link.click();
      const other = await opened;
      await other.waitForLoadState("domcontentloaded");
      expect(
        await other.evaluate(() => ({
          openerIsNull: window.opener === null,
          referrer: globalThis.document.referrer,
        }))
      ).toEqual({ openerIsNull: true, referrer: "" });
      expect(page.url()).toBe(before);
      await expect(page.getByRole("heading", { exact: true, name: "Link behavior" })).toBeVisible();
      await other.close();
    }
    expect(referrers).toEqual(["", "", ""]);
    await expect(page.locator('article a[href^="mailto:"]')).not.toHaveAttribute("target", "_blank");
    await page.getByRole("link", { exact: true, name: "Local document" }).click();
    await expect(page.getByRole("heading", { exact: true, name: "Second document" })).toBeVisible();
    expect(context.pages()).toEqual([page]);
  } finally {
    const stopped = await fixture.stop();
    expect(stopped.code, stopped.stderr).toBe(0);
    expect(stopped.cleanup?.cleanup).toBe("complete");
  }
});

test("system theme, manual persistence, diagram rendering and expanded media survive mode changes and external saves", async ({
  page,
  context,
}) => {
  const fixture = createFixture(nodePath.resolve("build/media-glance"));
  await page.emulateMedia({ colorScheme: "dark" });
  try {
    const ready = await fixture.ready;
    const info = await fixtureInfo(page, ready.fixtureUrl);
    await page.goto(info.viewerUrl);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page.getByRole("button", { exact: true, name: "Light mode" })).toBeVisible();
    const colors = () =>
      page.evaluate(() => {
        const style = globalThis.getComputedStyle(globalThis.document.documentElement);
        return {
          page: style.getPropertyValue("--page").trim(),
          ink: style.getPropertyValue("--ink").trim(),
          sidebar: style.getPropertyValue("--sidebar").trim(),
        };
      });
    expect(await colors()).toEqual({
      ink: "#e0e8f2",
      page: "#182331",
      sidebar: "#202e3e",
    });
    await expect.poll(() => page.evaluate(mediaFitReady, {})).toBeTruthy();
    const icon = await page.evaluate(async () => {
      const link = globalThis.document.querySelector('link[rel="icon"]');
      if (!(link instanceof HTMLLinkElement)) {
        throw new TypeError("Expected the favicon link");
      }
      const response = await globalThis.fetch(link.href);
      const svg = new globalThis.DOMParser().parseFromString(await response.text(), "image/svg+xml");
      const image = new globalThis.Image();
      image.src = link.href;
      await image.decode();
      return {
        status: response.status,
        mime: response.headers.get("content-type"),
        viewBox: svg.documentElement.getAttribute("viewBox"),
        scripts: svg.querySelectorAll("script, parsererror").length,
        decoded: image.naturalWidth > 0,
      };
    });
    expect(icon).toEqual({
      decoded: true,
      mime: "image/svg+xml",
      scripts: 0,
      status: 200,
      viewBox: "0 0 32 32",
    });
    const diagramPalette = () =>
      page.locator(".mermaid svg").evaluate((svg) => {
        const node = svg.querySelector(".nodeLabel");
        if (!node) {
          throw new Error("Expected a diagram label");
        }
        const label = globalThis.getComputedStyle(node);
        return {
          background: globalThis
            .getComputedStyle(globalThis.document.documentElement)
            .getPropertyValue("--page")
            .trim(),
          text: label.color,
          weight: label.fontWeight,
        };
      });
    await expect.poll(diagramPalette).toEqual({
      background: "#182331",
      text: "rgb(224, 232, 242)",
      weight: "600",
    });
    const initialFile = page.url();
    await page.evaluate(() => {
      const panel = globalThis.document.querySelector("#panel");
      const nav = globalThis.document.querySelector("nav");
      if (!panel || !nav) {
        throw new Error("Expected viewer scroll containers");
      }
      panel.scrollTop = 120;
      nav.scrollTop = 80;
    });
    const image = page
      .locator(".media-viewer")
      .filter({ has: page.locator("img") })
      .first();
    await image.getByRole("button", { name: /^Zoom in /u }).click();
    const zoom = await image.locator("output").textContent();
    if (zoom === null) {
      throw new Error("Expected image zoom text");
    }
    await page.evaluate(() => {
      const panel = globalThis.document.querySelector("#panel");
      const nav = globalThis.document.querySelector("nav");
      if (!panel || !nav) {
        throw new Error("Expected viewer scroll containers");
      }
      panel.scrollTop = 120;
      nav.scrollTop = 80;
    });
    const positions = await page.evaluate(() => {
      const panel = globalThis.document.querySelector("#panel");
      const nav = globalThis.document.querySelector("nav");
      if (!panel || !nav) {
        throw new Error("Expected viewer scroll containers");
      }
      return { document: panel.scrollTop, explorer: nav.scrollTop };
    });
    await page.getByRole("button", { exact: true, name: "Light mode" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await expect.poll(() => page.locator(".mermaid svg").count()).toBe(1);
    expect(await colors()).toEqual({
      ink: "#37352f",
      page: "#fffefc",
      sidebar: "#f7f7f5",
    });
    await expect.poll(diagramPalette).toEqual({
      background: "#fffefc",
      text: "rgb(36, 41, 47)",
      weight: "600",
    });
    await expect.poll(diagramPalette).toEqual({
      background: "#fffefc",
      text: "rgb(36, 41, 47)",
      weight: "600",
    });
    expect(await image.locator("img").evaluate((img) => globalThis.getComputedStyle(img).filter)).toBe("none");
    expect(page.url()).toBe(initialFile);
    await expect(image.locator("output")).toHaveText(zoom);
    expect(
      await page.evaluate(() => {
        const panel = globalThis.document.querySelector("#panel");
        const nav = globalThis.document.querySelector("nav");
        if (!panel || !nav) {
          throw new Error("Expected viewer scroll containers");
        }
        return { document: panel.scrollTop, explorer: nav.scrollTop };
      })
    ).toEqual(positions);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    const other = await context.newPage();
    await other.goto(info.viewerUrl);
    await expect(other.locator("html")).toHaveAttribute("data-theme", "light");
    await other.close();
    await expect.poll(() => page.evaluate(mediaFitReady, {})).toBeTruthy();
    const diagram = page
      .locator(".media-viewer")
      .filter({ has: page.locator("svg") })
      .first();
    await diagram.getByRole("button", { exact: true, name: "Zoom in Mermaid diagram" }).click();
    const diagramZoom = await diagram.locator("output").textContent();
    if (diagramZoom === null) {
      throw new Error("Expected diagram zoom text");
    }
    await diagram.getByRole("button", { exact: true, name: "Expand Mermaid diagram" }).click();
    await expect(page.locator(".media-dialog").getByRole("button", { name: /^(Light|Dark) mode$/u })).toHaveCount(0);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await expect(page.locator(".media-dialog")).toBeVisible();
    await expect(page.locator(".media-dialog output")).toHaveText(diagramZoom);
    await page.request.post(new URL("edit-diagram", ready.fixtureUrl).href);
    await expect(page.locator(".media-dialog")).toContainText("externally_updated_field");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await expect(page.locator(".media-dialog output")).toHaveText(diagramZoom);
    await expect(page.locator(".media-dialog").getByRole("button", { name: /^(Light|Dark) mode$/u })).toHaveCount(0);
    await page.locator(".media-dialog").getByRole("button", { exact: true, name: "Close expanded view" }).click();
    await page.getByRole("button", { exact: true, name: "Dark mode" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  } finally {
    const stopped = await fixture.stop();
    expect(stopped.code, stopped.stderr).toBe(0);
    expect(stopped.cleanup?.cleanup).toBe("complete");
  }
});

test("sidebar toggle hides the explorer, keeps document scroll, and persists across reloads", async ({ page }) => {
  const fixture = createFixture(nodePath.resolve("build/media-glance"));
  try {
    const ready = await fixture.ready;
    const info = await fixtureInfo(page, ready.fixtureUrl);
    // The app subscribes to live updates only after its initial render has
    // settled. Dropping the stream's open listener keeps the open-triggered
    // refresh from restoring an older document scroll during this case.
    await page.addInitScript(suppressInitialOpen);
    await page.goto(info.viewerUrl);
    await page.waitForFunction(() => globalThis.liveSubscribed);
    const layout = page.locator(".layout");
    const shown = page.getByRole("button", {
      exact: true,
      name: "Hide sidebar",
    });
    await expect(shown).toHaveAttribute("aria-controls", "sidebar");
    await expect(shown).toHaveAttribute("aria-expanded", "true");
    await expect(layout).toHaveAttribute("data-sidebar", "shown");
    const scrollTop = () => page.locator("#panel").evaluate((panel) => panel.scrollTop);
    await page.locator("#panel").evaluate((panel) => {
      panel.scrollTop = 240;
    });
    const before = await scrollTop();
    expect(before).toBeGreaterThan(0);
    await shown.click();
    await expect(layout).toHaveAttribute("data-sidebar", "collapsed");
    await expect(page.getByRole("button", { exact: true, name: "Show sidebar" })).toHaveAttribute(
      "aria-expanded",
      "false"
    );
    await expect(page.locator("#sidebar")).toBeHidden();
    expect(await scrollTop()).toBe(before);
    expect(
      await page.evaluate(() => {
        const panel = globalThis.document.querySelector("#panel");
        const layout = globalThis.document.querySelector(".layout");
        if (!panel || !layout) {
          throw new Error("Expected viewer layout");
        }
        return panel.getBoundingClientRect().width - layout.getBoundingClientRect().width;
      })
    ).toBe(0);
    await page.getByRole("button", { exact: true, name: "Show sidebar" }).click();
    await expect(layout).toHaveAttribute("data-sidebar", "shown");
    expect(await scrollTop()).toBe(before);
    await page.getByRole("button", { exact: true, name: "Hide sidebar" }).click();
    await page.reload();
    await expect(layout).toHaveAttribute("data-sidebar", "collapsed");
    expect(await page.evaluate(() => globalThis.localStorage.getItem("media-glance.sidebar"))).toBe("hidden");
    await page.getByRole("button", { exact: true, name: "Show sidebar" }).click();
    await expect(layout).toHaveAttribute("data-sidebar", "shown");
    expect(await page.evaluate(() => globalThis.localStorage.getItem("media-glance.sidebar"))).toBe("shown");
    await page.reload();
    await expect(layout).toHaveAttribute("data-sidebar", "shown");
    await expect(page.locator("#sidebar")).toBeVisible();
  } finally {
    const stopped = await fixture.stop();
    expect(stopped.code, stopped.stderr).toBe(0);
    expect(stopped.cleanup?.cleanup).toBe("complete");
  }
});

test("sidebar resizer drags with the mouse, clamps at both limits, keeps scroll, and survives reloads and collapse", async ({
  page,
}) => {
  const fixture = createFixture(nodePath.resolve("build/media-glance"));
  try {
    const ready = await fixture.ready;
    const info = await fixtureInfo(page, ready.fixtureUrl);
    // Same live-subscription gate as the sidebar toggle journey, so the
    // open-triggered refresh cannot restore an older document scroll.
    await page.addInitScript(suppressInitialOpen);
    await page.goto(info.viewerUrl);
    await page.waitForFunction(() => globalThis.liveSubscribed);
    const layout = page.locator(".layout");
    const handle = page.locator("#sidebar-resizer");
    const sidebar = page.locator("#sidebar");
    const width = () => sidebar.evaluate((node) => node.getBoundingClientRect().width);
    const handleX = async () => {
      const box = await handle.boundingBox();
      if (!box) {
        throw new Error("Expected a visible sidebar resizer");
      }
      return box.x + box.width / MIDPOINT_DIVISOR;
    };
    /** @param {number} targetX */
    const dragTo = async (targetX) => {
      const box = await handle.boundingBox();
      if (!box) {
        throw new Error("Expected a visible sidebar resizer");
      }
      const y = box.y + box.height / MIDPOINT_DIVISOR;
      await page.mouse.move(box.x + box.width / MIDPOINT_DIVISOR, y);
      await page.mouse.down();
      await page.mouse.move(targetX, y, { steps: 5 });
      await page.mouse.up();
    };
    const viewport = await page.evaluate(() => globalThis.innerWidth);
    const maximum = Math.min(MAX_SIDEBAR_WIDTH_PX, Math.floor(viewport * MAX_SIDEBAR_VIEWPORT_RATIO));
    const scrollTop = () => page.locator("#panel").evaluate((panel) => panel.scrollTop);
    await page.locator("#panel").evaluate((panel) => {
      panel.scrollTop = 240;
    });
    const before = await scrollTop();
    expect(before).toBeGreaterThan(0);
    const initial = await width();
    await expect(handle).toHaveAttribute("aria-valuenow", String(initial));

    await dragTo((await handleX()) + SIDEBAR_DRAG_INPUT_PX);
    await expect.poll(width).toBeCloseTo(initial + EXPECTED_SIDEBAR_DRAG_GROWTH_PX, 0);
    expect(await scrollTop()).toBe(before);
    expect(await page.evaluate(() => globalThis.localStorage.getItem("media-glance.sidebar-width"))).toBe(
      String(initial + EXPECTED_SIDEBAR_DRAG_GROWTH_PX)
    );

    await dragTo(viewport - SIDEBAR_EDGE_PADDING_PX);
    await expect.poll(width).toBeCloseTo(maximum, 0);
    expect(await scrollTop()).toBe(before);

    await dragTo(0);
    await expect.poll(width).toBeCloseTo(EXPECTED_MINIMUM_SIDEBAR_PX, 0);

    await dragTo((await handleX()) + SIDEBAR_SECOND_DRAG_INPUT_PX);
    await expect.poll(width).toBeCloseTo(EXPECTED_SECOND_SIDEBAR_PX, 0);
    await page.reload();
    await expect(layout).toHaveAttribute("data-sidebar", "shown");
    await expect.poll(width).toBeCloseTo(EXPECTED_SECOND_SIDEBAR_PX, 0);

    await page.getByRole("button", { exact: true, name: "Hide sidebar" }).click();
    await expect(layout).toHaveAttribute("data-sidebar", "collapsed");
    await expect(handle).toBeHidden();
    await page.getByRole("button", { exact: true, name: "Show sidebar" }).click();
    await expect(layout).toHaveAttribute("data-sidebar", "shown");
    await expect(handle).toBeVisible();
    await expect.poll(width).toBeCloseTo(EXPECTED_SECOND_SIDEBAR_PX, 0);
  } finally {
    const stopped = await fixture.stop();
    expect(stopped.code, stopped.stderr).toBe(0);
    expect(stopped.cleanup?.cleanup).toBe("complete");
  }
});

// @scenario specs/behaviours/mermaid.feature: An explicit fill on an ER entity applies to every attribute row
test("explicit ER fills and label colors remain readable while unstyled rows keep theme stripes", async ({ page }) => {
  const fixture = createFixture(nodePath.resolve("build/media-glance"));
  await page.emulateMedia({ colorScheme: "light" });
  try {
    const ready = await fixture.ready;
    const info = await fixtureInfo(page, ready.fixtureUrl);
    const address = new URL(info.viewerUrl);
    address.searchParams.set("file", "zz-selected/nested/er-styles.md");
    await page.addInitScript(() => {
      const Source = globalThis.EventSource;
      /** @type {Array<() => void>} */
      const pending = [];
      let holdOpen = true;
      globalThis.releaseInitialEROpen = () => {
        holdOpen = false;
        for (const callback of pending.splice(0)) {
          callback();
        }
      };
      globalThis.EventSource = class extends Source {
        /**
         * @param {string} type
         * @param {unknown} listener
         * @param {boolean | AddEventListenerOptions} [options]
         */
        addEventListener(type, listener, options) {
          /** @param {Event} event */
          const onOpen = (event) => {
            const apply = () => {
              if (typeof listener !== "function") {
                throw new TypeError("Expected the open listener");
              }
              Reflect.apply(listener, this, [event]);
            };
            if (holdOpen) {
              pending.push(apply);
              globalThis.initialEROpenQueued = true;
            } else {
              apply();
            }
          };
          const wrapped = type === "open" ? onOpen : listener;
          /** @type {unknown} */
          const add = Reflect.get(Source.prototype, "addEventListener");
          if (typeof add !== "function") {
            throw new TypeError("Expected native event registration");
          }
          Reflect.apply(add, this, [type, wrapped, options]);
        }
      };
      let renders = 0;
      globalThis.loadMermaid = async () => {
        const { default: mermaid } = await import(
          new URL("./vendor/mermaid.esm.min.mjs", globalThis.location.href).href
        );
        return {
          default: {
            initialize: (config) => mermaid.initialize(config),
            render: async (...args) => {
              const result = await mermaid.render(...args);
              // Hold the first SSE refresh before its first and fifth SVGs attach.
              if ([6, 10].includes(++renders)) {
                /** @type {PromiseWithResolvers<void>} */
                const gate = Promise.withResolvers();
                globalThis.pendingERRender = renders;
                globalThis.releaseERRender = gate.resolve;
                await gate.promise;
              }
              return result;
            },
          },
        };
      };
    });
    await page.goto(address.href);
    const colors = () =>
      page.locator(".mermaid svg").evaluateAll((svgs) =>
        svgs.map((svg) => {
          const node = svg.querySelector("g.node");
          if (!node) {
            return { even: [], labels: [], odd: [], rows: [] };
          }
          /**
           * @param {string} selector
           * @returns {string[]} The matched fills.
           */
          const painted = (selector) =>
            [...node.querySelectorAll(selector)]
              .filter((path) => path.getAttribute("fill") !== "none")
              .map((path) => globalThis.getComputedStyle(path).fill);
          return {
            labels: [...node.querySelectorAll(".nodeLabel")].map((label) => globalThis.getComputedStyle(label).color),
            rows: painted(".row-rect-odd path, .row-rect-even path"),
            odd: painted(".row-rect-odd path"),
            even: painted(".row-rect-even path"),
          };
        })
      );
    for (const mode of ["light", "dark"]) {
      await expect(page.locator("html")).toHaveAttribute("data-theme", mode);
      await expect.poll(() => page.locator(".mermaid svg").count()).toBe(5);
      const expectedLabel = mode === "light" ? "rgb(36, 41, 47)" : "rgb(224, 232, 242)";
      const releaseRender = () =>
        page.evaluate(() => {
          if (!globalThis.releaseERRender) {
            throw new Error("Expected render release");
          }
          globalThis.releaseERRender();
        });
      if (mode === "light") {
        await page.waitForFunction(() => globalThis.initialEROpenQueued);
        await page.evaluate(() => {
          if (!globalThis.releaseInitialEROpen) {
            throw new Error("Expected initial event release");
          }
          globalThis.releaseInitialEROpen();
        });
        await page.waitForFunction(() => globalThis.pendingERRender === 6);
        expect(await page.locator(".mermaid svg").count()).toBe(0);
      }
      const fills = ["rgb(1, 115, 178)", "rgb(40, 100, 60)", "rgb(96, 64, 128)"];
      /** @type {Awaited<ReturnType<typeof colors>> | undefined} */
      let samples;
      /** @type {number[]} */
      const observedCounts = [];
      let settled = false;
      const readiness = expect
        .poll(async () => {
          samples = await colors();
          observedCounts.push(samples.length);
          return samples.map((sample, index) => {
            const fill = fills[index];
            return {
              labels:
                sample.labels.length > 0 &&
                sample.labels.every((value) => value === (fill ? "rgb(255, 255, 255)" : expectedLabel)),
              rows:
                sample.rows.length > 0 &&
                (fill
                  ? sample.rows.every((value) => value === fill)
                  : sample.odd.length > 0 &&
                    sample.even.length > 0 &&
                    sample.odd.every((value) => value === sample.odd[0]) &&
                    sample.even.every((value) => value === sample.even[0]) &&
                    sample.odd[0] !== sample.even[0]),
            };
          });
        })
        .toEqual(Array.from({ length: 5 }, () => ({ labels: true, rows: true })))
        .then(
          () => {
            settled = true;
            return null;
          },
          (error) => {
            settled = true;
            return error;
          }
        );
      if (mode === "light") {
        await expect.poll(() => observedCounts.includes(0)).toBe(true);
        expect(settled).toBe(false);
        await releaseRender();
        await page.waitForFunction(() => globalThis.pendingERRender === 10);
        await expect.poll(() => observedCounts.includes(4)).toBe(true);
        expect(settled).toBe(false);
        await releaseRender();
      }
      expect(await readiness).toBeNull();
      // Assert the successful poll's snapshot; a fresh read can race another redraw.
      if (!samples) {
        throw new Error("Expected the completed diagram snapshot");
      }
      for (const [index, fill] of fills.entries()) {
        const sample = samples[index];
        if (!sample) {
          throw new Error(`Expected diagram snapshot ${index}`);
        }
        expect(sample.rows.length).toBeGreaterThan(0);
        expect(sample.labels.length).toBeGreaterThan(0);
        expect(sample.rows.every((value) => value === fill)).toBe(true);
        expect(sample.labels.every((value) => value === "rgb(255, 255, 255)")).toBe(true);
      }
      for (const sample of samples.slice(3)) {
        expect(sample.labels.length).toBeGreaterThan(0);
        expect(sample.odd.length).toBeGreaterThan(0);
        expect(sample.even.length).toBeGreaterThan(0);
        expect(sample.odd[0]).not.toBe(sample.even[0]);
        expect(sample.labels.every((value) => value === expectedLabel)).toBe(true);
      }
      if (mode === "light") {
        await page.getByRole("button", { exact: true, name: "Dark mode" }).click();
      }
    }
  } finally {
    const stopped = await fixture.stop();
    expect(stopped.code, stopped.stderr).toBe(0);
    expect(stopped.cleanup?.cleanup).toBe("complete");
  }
});

test("code previews highlight Python, Go, and Markdown while copying exact source in both themes", async ({
  page,
  context,
}) => {
  const fixture = createFixture(nodePath.resolve("build/media-glance"));
  try {
    const ready = await fixture.ready;
    const info = await fixtureInfo(page, ready.fixtureUrl);
    const address = new URL(info.viewerUrl);
    address.searchParams.set("file", "zz-selected/nested/hello.py");
    await context.grantPermissions(["clipboard-read", "clipboard-write"], {
      origin: address.origin,
    });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(address.href);
    await expect(page.locator('link[rel="stylesheet"][href="syntax.css"]')).toHaveCount(1);
    const stylesheet = await page.request.get(new URL("syntax.css", address).href);
    expect(stylesheet.status()).toBe(HTTP_OK);
    const code = page.locator("#panel pre > code");
    const python = 'def answer():\n\treturn "test"\n';
    // Live refresh can replace the preview between locator calls. Sample both
    // connected elements together so a detached pre cannot supply an empty size.
    await expect
      .poll(() =>
        page.evaluate(() => {
          const current = document.querySelector("#panel pre > code");
          const pre = current?.parentElement;
          if (!current?.isConnected || !pre?.isConnected) {
            return null;
          }
          const codeStyle = getComputedStyle(current);
          const preStyle = getComputedStyle(pre);
          return {
            background: codeStyle.backgroundColor,
            fontSizeInherited: preStyle.fontSize !== "" && codeStyle.fontSize === preStyle.fontSize,
          };
        })
      )
      .toEqual({
        background: "rgba(0, 0, 0, 0)",
        fontSizeInherited: true,
      });
    await expect(code).toContainText(python.trim());
    await expect(code.locator("span").first()).toBeVisible();
    const darkToken = await code
      .locator("span")
      .first()
      .evaluate((token) => globalThis.getComputedStyle(token).color);
    expect(darkToken).not.toBe("");
    await page.getByRole("button", { exact: true, name: "Copy code" }).click();
    await expect(page.locator("pre [role=status]")).toHaveText("Copied");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(python);
    await page.getByRole("button", { exact: true, name: "Light mode" }).click();
    const lightToken = await code
      .locator("span")
      .first()
      .evaluate((token) => globalThis.getComputedStyle(token).color);
    expect(lightToken).not.toBe(darkToken);
    expect(await code.evaluate((element) => element.textContent)).toBe(python);

    address.searchParams.set("file", "zz-selected/nested/hello-crlf.py");
    await page.goto(address.href);
    const crlfCode = page.locator("#panel pre > code");
    const crlfPython = 'def answer():\r\n\treturn "test"\r\n';
    await expect(crlfCode.locator("span").first()).toBeVisible();
    expect(await crlfCode.evaluate((element) => element.textContent)).toBe(crlfPython);
    await page.getByRole("button", { exact: true, name: "Copy code" }).click();
    await expect(page.locator("pre [role=status]")).toHaveText("Copied");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(crlfPython);

    address.searchParams.set("file", "zz-selected/nested/hello-no-final.py");
    await page.goto(address.href);
    const noFinalCode = page.locator("#panel pre > code");
    const noFinalPython = 'print("no final newline")';
    expect(await noFinalCode.evaluate((element) => element.textContent)).toBe(noFinalPython);
    await page.getByRole("button", { exact: true, name: "Copy code" }).click();
    await expect(page.locator("pre [role=status]")).toHaveText("Copied");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(noFinalPython);

    address.searchParams.set("file", "zz-selected/nested/hello.go");
    await page.goto(address.href);
    await expect(code.locator("span").first()).toBeVisible();
    expect(await code.evaluate((element) => element.textContent)).toBe(
      'package main\n\nfunc main() {\n\tprintln("hello")\n}\n'
    );

    address.searchParams.set("file", "zz-selected/nested/copy.md");
    await page.goto(address.href);
    await expect(page.locator("article pre code span").first()).toBeVisible();
    const fenced = page.locator("article pre > code");
    expect(await fenced.evaluate((element) => element.textContent)).toContain(
      'GET /notes?x=1&y=2\n\t{"label":"<safe>"}\n'
    );

    address.searchParams.set("file", "zz-selected/nested/unknown.odd");
    await page.goto(address.href);
    const plain = page.locator("#panel pre > code");
    await expect(plain.locator("span")).toHaveCount(0);
    expect(await plain.evaluate((element) => element.textContent)).toBe("<script>plain text only</script>\n");
    await expect(plain.locator("script")).toHaveCount(0);
  } finally {
    const stopped = await fixture.stop();
    expect(stopped.code, stopped.stderr).toBe(0);
    expect(stopped.cleanup?.cleanup).toBe("complete");
  }
});

test("file finder searches closed folders, supports repeat searches, and stacks over expanded diagrams", async ({
  page,
}) => {
  const fixture = createFixture(nodePath.resolve("build/media-glance"));
  try {
    const ready = await fixture.ready;
    const info = await fixtureInfo(page, ready.fixtureUrl);
    await page.goto(info.viewerUrl);
    const searchButton = page.getByRole("button", {
      exact: true,
      name: "Search files",
    });
    const dialog = page.getByRole("dialog", { name: "Search files" });
    const query = page.getByRole("searchbox", { name: "File name or path" });
    await page.keyboard.press("Meta+k");
    await expect(dialog).toBeHidden();
    await page.keyboard.press("Control+k");
    await expect(dialog).toBeVisible();
    await expect(query).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(searchButton).toBeFocused();
    await searchButton.click();
    await expect(dialog).toBeVisible();
    await expect(query).toBeFocused();
    await expect(page.getByRole("status").filter({ hasText: /type/iu })).toBeVisible();

    await query.fill("hello");
    const goResult = page.getByRole("option").filter({ hasText: "zz-selected/nested/hello.go" });
    await expect(goResult).toBeVisible();
    await goResult.focus();
    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden();
    await expect(page.locator(".file-title")).toHaveText("zz-selected/nested/hello.go");

    await searchButton.click();
    await query.fill("hidden.py");
    await expect(page.getByRole("option").filter({ hasText: "a000-directory/hidden.py" })).toBeVisible();
    await page.getByRole("button", { exact: true, name: "Close" }).focus();
    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden();
    await expect(page.locator(".file-title")).toHaveText("zz-selected/nested/hello.go");

    await searchButton.click();
    await query.fill("hidden.py");
    const hidden = page.getByRole("option").filter({ hasText: "a000-directory/hidden.py" });
    await expect(hidden).toBeVisible();
    await expect(hidden).toContainText("a000-directory/hidden.py");
    await query.press("ArrowDown");
    await query.press("Enter");
    await expect(dialog).toBeHidden();
    await expect(page.locator(".file-title")).toHaveText("a000-directory/hidden.py");
    await expect(page.locator("#panel pre > code")).toContainText("found in a closed folder");

    await searchButton.click();
    await query.fill("hello.go");
    await page.getByRole("option").filter({ hasText: "hello.go" }).click();
    await expect(page.locator(".file-title")).toHaveText("zz-selected/nested/hello.go");

    const address = new URL(info.viewerUrl);
    address.searchParams.set("file", "zz-selected/nested/current.md");
    await page.goto(address.href);
    await page.getByRole("button", { name: "Expand Mermaid diagram" }).first().click();
    const expanded = page.locator(".media-dialog");
    await expect(expanded).toBeVisible();
    await page.keyboard.press("Control+k");
    await expect(dialog).toBeVisible();
    await expect(query).toBeFocused();
    await expect(expanded).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(expanded).toBeVisible();
  } finally {
    const stopped = await fixture.stop();
    expect(stopped.code, stopped.stderr).toBe(0);
    expect(stopped.cleanup?.cleanup).toBe("complete");
  }
});

test("Mermaid defaults use strong theme labels and keep authored styles and multiline labels", async ({ page }) => {
  const fixture = createFixture(nodePath.resolve("build/media-glance"));
  try {
    const ready = await fixture.ready;
    const info = await fixtureInfo(page, ready.fixtureUrl);
    const address = new URL(info.viewerUrl);
    address.searchParams.set("file", "zz-selected/nested/mermaid-labels.md");
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(address.href);
    const defaultLabel = page.locator(".mermaid .nodeLabel").filter({ hasText: "Default first line" });
    await expect(defaultLabel).toBeVisible();
    const renderedStyles = await page.locator(".mermaid svg style").first().textContent();
    expect(renderedStyles).toMatch(/\.nodeLabel[^}]*font-weight:600/u);
    await expect
      .poll(() =>
        defaultLabel.evaluate((label) => {
          if (!(label instanceof HTMLElement)) {
            throw new TypeError("Expected HTML diagram label");
          }
          return {
            color: getComputedStyle(label).color,
            height: label.getBoundingClientRect().height,
            text: label.innerText,
            weight: getComputedStyle(label).fontWeight,
          };
        })
      )
      .toEqual({
        color: "rgb(224, 232, 242)",
        height: expect.any(Number),
        text: "Default first line\nDefault second line",
        weight: "600",
      });
    expect(
      await defaultLabel.evaluate((label) => {
        const box = label.getBoundingClientRect();
        const foreign = label.closest("foreignObject");
        if (!foreign) {
          throw new Error("Expected diagram label container");
        }
        const container = foreign.getBoundingClientRect();
        return {
          fits: box.top >= container.top - 1 && box.bottom <= container.bottom + 1,
          height: box.height,
        };
      })
    ).toEqual({ fits: true, height: expect.any(Number) });
    for (const [selector, text] of [
      ["svg text", "Default title"],
      [".edgeLabels span.edgeLabel", "Default edge"],
    ]) {
      const label = page.locator(`.mermaid ${selector}`).filter({ hasText: text });
      await expect(label).toHaveCSS("font-weight", "600");
      await expect(label).toHaveCSS("color", "rgb(224, 232, 242)");
    }
    const explicitLabel = page.locator(".mermaid .nodeLabel").filter({ hasText: "Explicit style" });
    await expect(explicitLabel).toHaveCSS("color", "rgb(255, 221, 0)");
    await expect(explicitLabel).toHaveCSS("font-weight", "400");
    const classDefLabel = page.locator(".mermaid .nodeLabel").filter({ hasText: "ClassDef style" });
    await expect(classDefLabel).toHaveCSS("color", "rgb(119, 255, 153)");
    await expect(classDefLabel).toHaveCSS("font-weight", "400");

    await page.getByRole("button", { exact: true, name: "Light mode" }).click();
    await expect(defaultLabel).toHaveCSS("color", "rgb(36, 41, 47)");
    await expect(defaultLabel).toHaveCSS("font-weight", "600");
    const zoom = page.getByRole("button", { name: "Zoom in Mermaid diagram" }).first();
    await zoom.click();
    const percent = page.locator(".mermaid output").first();
    await expect(percent).not.toHaveText("100%");
    await page.getByRole("button", { name: "Expand Mermaid diagram" }).first().click();
    const expandedDefaultLabel = page.locator(".media-dialog .nodeLabel").filter({ hasText: "Default first line" });
    await expect(expandedDefaultLabel).toHaveCSS("font-weight", "600");
    await page.request.post(new URL("edit-mermaid-labels", ready.fixtureUrl).href);
    await expect(page.locator(".media-dialog")).toContainText("Externally updated style");
  } finally {
    const stopped = await fixture.stop();
    expect(stopped.code, stopped.stderr).toBe(0);
    expect(stopped.cleanup?.cleanup).toBe("complete");
  }
});

test("fenced code copy preserves exact text and refreshes after outside saves", async ({ page, context }) => {
  const fixture = createFixture(nodePath.resolve("build/media-glance"));
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  try {
    const ready = await fixture.ready;
    const info = await fixtureInfo(page, ready.fixtureUrl);
    const address = new URL(info.viewerUrl);
    address.searchParams.set("file", "zz-selected/nested/copy.md");
    await page.goto(address.href);
    const button = page.getByRole("button", { exact: true, name: "Copy code" });
    await expect(button).toHaveCount(1);
    expect(await page.locator("p code").count()).toBe(1);
    await button.focus();
    await button.press("Space");
    await expect(page.locator("pre [role=status]")).toHaveText("Copied");
    expect(await page.evaluate(() => globalThis.navigator.clipboard.readText())).toBe(
      'GET /notes?x=1&y=2\n\t{"label":"<safe>"}\n'
    );
    const placement = await page.locator("pre").evaluate((pre) => {
      const copyControl = pre.querySelector("button");
      const codeElement = pre.querySelector("code");
      if (!copyControl || !codeElement) {
        throw new Error("Expected code and copy control");
      }
      const parent = pre.getBoundingClientRect();
      const control = copyControl.getBoundingClientRect();
      const code = codeElement.getBoundingClientRect();
      return {
        clear: control.bottom <= code.top,
        topRight: control.top < code.top && control.right <= parent.right,
      };
    });
    expect(placement).toEqual({ clear: true, topRight: true });
    expect(await page.locator("pre code").evaluate((code) => globalThis.getComputedStyle(code).fontFamily)).toContain(
      "Source Code Pro"
    );
    const lightBlock = await page.locator("pre").elementHandle();
    await page.getByRole("button", { exact: true, name: "Dark mode" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    // The theme switch sets data-theme at once, then re-renders the document
    // and replaces every code block. Wait for that replacement, and read the
    // new block in one page task, so a detached block cannot report empty
    // computed colors.
    await page.waitForFunction((block) => !block.isConnected, lightBlock);
    const darkPlacement = await page.evaluate(() => {
      const pre = document.querySelector("pre");
      const copyControl = pre?.querySelector("button");
      const codeElement = pre?.querySelector("code");
      if (!copyControl || !codeElement) {
        throw new Error("Expected code and copy control");
      }
      const control = copyControl.getBoundingClientRect();
      const code = codeElement.getBoundingClientRect();
      const style = globalThis.getComputedStyle(copyControl);
      return {
        clear: control.bottom <= code.top,
        readable: style.color !== style.backgroundColor,
      };
    });
    expect(darkPlacement).toEqual({ clear: true, readable: true });
    await page.request.post(new URL("edit-code", ready.fixtureUrl).href);
    await expect(page.locator("pre code")).toContainText("external update");
    await button.click();
    await expect(page.locator("pre [role=status]")).toHaveText("Copied");
    expect(await page.evaluate(() => globalThis.navigator.clipboard.readText())).toBe(
      '{\n\t"saved": "external update"\n}\n'
    );
  } finally {
    const stopped = await fixture.stop();
    expect(stopped.code, stopped.stderr).toBe(0);
    expect(stopped.cleanup?.cleanup).toBe("complete");
  }
});

test("bundled free fonts load offline for prose, controls, code, Mermaid and native MathML", async ({ page }) => {
  const fixture = createFixture(nodePath.resolve("build/media-glance"));
  /** @type {string[]} */
  const outbound = [];
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "127.0.0.1") {
      return route.continue();
    }
    outbound.push(url.hostname);
    return route.abort();
  });
  try {
    const ready = await fixture.ready;
    const info = await fixtureInfo(page, ready.fixtureUrl);
    const address = new URL(info.viewerUrl);
    address.searchParams.set("file", "zz-selected/nested/math.md");
    await page.goto(address.href);
    await requireNativeMathML(page);
    const fonts = await page.evaluate(async () => {
      const specs = [
        '400 16px "Source Serif 4"',
        '700 16px "Source Serif 4"',
        'italic 400 16px "Source Serif 4"',
        'italic 700 16px "Source Serif 4"',
        '400 14px "Source Sans 3"',
        '400 14px "Source Code Pro"',
        '400 16px "STIX Two Math"',
      ];
      const loaded = await Promise.all(
        specs.map(async (value) => {
          const faces = await globalThis.document.fonts.load(value);
          return faces.length > 0 && faces.every((face) => face.status === "loaded");
        })
      );
      await globalThis.document.fonts.ready;
      return loaded;
    });
    expect(fonts).toEqual(Array(EXPECTED_WEB_FONT_COUNT).fill(true));
    const familiesHandle = await page.waitForFunction(() => {
      const prose = globalThis.document.querySelector("article");
      const ui = globalThis.document.querySelector("#theme-toggle");
      const diagramMath = globalThis.document.querySelector(".mermaid .media-viewer math");
      const math = globalThis.document.querySelector("math");
      const diagram = globalThis.document.querySelector(".mermaid .nodeLabel");
      if (!prose || !ui || !math || !diagram || !diagramMath) {
        return false;
      }
      return {
        diagram: globalThis.getComputedStyle(diagram).fontFamily,
        math: globalThis.getComputedStyle(math).fontFamily,
        prose: globalThis.getComputedStyle(prose).fontFamily,
        ui: globalThis.getComputedStyle(ui).fontFamily,
      };
    });
    const families = await familiesHandle.jsonValue();
    await familiesHandle.dispose();
    if (!families) {
      throw new Error("Expected loaded font families");
    }
    expect(families.prose).toContain("Source Serif 4");
    expect(families.ui).toContain("Source Sans 3");
    expect(families.math).toContain("STIX Two Math");
    expect(families.diagram).toContain("Source Sans 3");
    /**
     * @param {string} selector
     * @returns {Promise<{viewBox: string | null, labels: Array<{family: string, width: number}>, math: string[]}>} The rendered diagram geometry.
     */
    const geometry = (selector) =>
      page.locator(selector).evaluate((svg) => ({
        viewBox: svg.getAttribute("viewBox"),
        labels: [...svg.querySelectorAll(".nodeLabel")].map((label) => {
          if (!(label instanceof HTMLElement)) {
            throw new TypeError("Expected HTML diagram label");
          }
          return { family: globalThis.getComputedStyle(label).fontFamily, width: label.offsetWidth };
        }),
        math: [...svg.querySelectorAll("math")].map((node) => globalThis.getComputedStyle(node).fontFamily),
      }));
    const ordinary = await geometry(".mermaid svg");
    expect(ordinary.labels.length).toBeGreaterThan(0);
    expect(ordinary.math.length).toBeGreaterThan(0);
    await page.getByRole("button", { exact: true, name: "Expand Mermaid diagram" }).click();
    const expanded = await geometry("dialog svg");
    expect(expanded.viewBox).toBe(ordinary.viewBox);
    expect(expanded.labels.map((label) => label.family)).toEqual(ordinary.labels.map((label) => label.family));
    expect(expanded.math).toEqual(ordinary.math);
    expect(expanded.math.every((family) => family.includes("STIX Two Math"))).toBe(true);
    // Expansion must retain label metrics, not just a font name declaration.
    for (const [index, label] of expanded.labels.entries()) {
      const original = ordinary.labels[index];
      if (!original) {
        throw new Error(`Expected original diagram label ${index}`);
      }
      expect(label.width).toBeCloseTo(original.width, 1);
    }
    await expect(page.locator(".media-dialog [data-theme-control]")).toHaveCount(0);
    await page.getByRole("button", { exact: true, name: "Close expanded view" }).click();
    const restored = await geometry(".mermaid svg");
    expect(restored.labels).toEqual(ordinary.labels);
    expect(outbound).toEqual([]);
  } finally {
    const stopped = await fixture.stop();
    expect(stopped.code, stopped.stderr).toBe(0);
    expect(stopped.cleanup?.cleanup).toBe("complete");
  }
});

test("native MathML readiness survives an initial SSE refresh between renders", async ({ page }) => {
  const fixture = createFixture(nodePath.resolve("build/media-glance"));
  try {
    const ready = await fixture.ready;
    const info = await fixtureInfo(page, ready.fixtureUrl);
    await page.addInitScript(() => {
      const Source = globalThis.EventSource;
      /** @type {Array<() => void>} */
      const pending = [];
      let holdOpen = true;
      globalThis.releaseInitialOpen = () => {
        holdOpen = false;
        for (const callback of pending.splice(0)) {
          callback();
        }
      };
      globalThis.EventSource = class extends Source {
        /**
         * @param {string} type
         * @param {unknown} listener
         * @param {boolean | AddEventListenerOptions} [options]
         */
        addEventListener(type, listener, options) {
          /** @param {Event} event */
          const onOpen = (event) => {
            const apply = () => {
              if (typeof listener !== "function") {
                throw new TypeError("Expected the open listener");
              }
              Reflect.apply(listener, this, [event]);
            };
            if (holdOpen) {
              pending.push(apply);
              globalThis.initialOpenQueued = true;
            } else {
              apply();
            }
          };
          const wrapped = type === "open" ? onOpen : listener;
          /** @type {unknown} */
          const add = Reflect.get(Source.prototype, "addEventListener");
          if (typeof add !== "function") {
            throw new TypeError("Expected native event registration");
          }
          Reflect.apply(add, this, [type, wrapped, options]);
        }
      };
      let renders = 0;
      globalThis.loadMermaid = async () => {
        const { default: mermaid } = await import(
          new URL("./vendor/mermaid.esm.min.mjs", globalThis.location.href).href
        );
        return {
          default: {
            initialize: (config) => mermaid.initialize(config),
            render: async (...args) => {
              const result = await mermaid.render(...args);
              if (++renders === 2) {
                /** @type {PromiseWithResolvers<void>} */
                const gate = Promise.withResolvers();
                globalThis.releaseSecondMathRender = gate.resolve;
                await gate.promise;
              }
              return result;
            },
          },
        };
      };
    });
    const address = new URL(info.viewerUrl);
    address.searchParams.set("file", "zz-selected/nested/math.md");
    await page.goto(address.href);
    await page.getByRole("button", { exact: true, name: "Zoom in Mermaid diagram" }).waitFor();
    await requireNativeMathML(page);
    await page.waitForFunction(() => globalThis.initialOpenQueued, undefined, {
      timeout: 10_000,
    });
    await page.evaluate(() => {
      if (!globalThis.releaseInitialOpen) {
        throw new Error("Expected initial event release");
      }
      globalThis.releaseInitialOpen();
    });
    await page.waitForFunction(() => typeof globalThis.releaseSecondMathRender === "function", undefined, {
      timeout: 10_000,
    });
    expect(await page.locator(".mermaid math").count()).toBe(0);
    const outcome = requireNativeMathML(page).then(
      () => null,
      (error) => error
    );
    await page.evaluate(() => {
      if (!globalThis.releaseSecondMathRender) {
        throw new Error("Expected math render release");
      }
      globalThis.releaseSecondMathRender();
    });
    expect(await outcome).toBeNull();
    expect(await page.locator(".mermaid math").count()).toBeGreaterThan(0);
  } finally {
    const stopped = await fixture.stop();
    expect(stopped.code, stopped.stderr).toBe(0);
    expect(stopped.cleanup?.cleanup).toBe("complete");
  }
});

test("downloaded images are not ready until their fit callbacks have applied", async ({ page }) => {
  const fixture = createFixture(nodePath.resolve("build/media-glance"));
  try {
    const ready = await fixture.ready;
    await page.goto(ready.fixtureUrl);
    const info = await fixtureInfo(page, ready.fixtureUrl);
    await page.addInitScript(() => {
      /** @type {Array<() => void>} */
      const queued = [];
      globalThis.holdImageFits = () => {
        globalThis.releaseImageFits = () => {
          globalThis.releaseImageFits = undefined;
          for (const callback of queued.splice(0)) {
            callback();
          }
        };
      };
      globalThis.holdImageFits();
      const Observer = globalThis.ResizeObserver;
      globalThis.ResizeObserver = class extends Observer {
        /** @param {ResizeObserverCallback} callback */
        constructor(callback) {
          super((entries, observer) => {
            const apply = () => callback(entries, observer);
            if (globalThis.releaseImageFits && entries.some((entry) => entry.target.querySelector("img"))) {
              queued.push(apply);
            } else {
              apply();
            }
          });
        }
      };
      /** @type {unknown} */
      const add = Reflect.get(globalThis.HTMLImageElement.prototype, "addEventListener");
      if (typeof add !== "function") {
        throw new TypeError("Expected native image event registration");
      }
      /**
       * @this {HTMLImageElement}
       * @param {string} type
       * @param {unknown} listener
       * @param {boolean | AddEventListenerOptions} [options]
       */
      globalThis.HTMLImageElement.prototype.addEventListener = function (type, listener, options) {
        /** @param {Event} event */
        const onLoad = (event) => {
          const apply = () => {
            if (typeof listener !== "function") {
              throw new TypeError("Expected the image load listener");
            }
            Reflect.apply(listener, this, [event]);
          };
          if (globalThis.releaseImageFits) {
            queued.push(apply);
          } else {
            apply();
          }
        };
        const wrapped = type === "load" ? onLoad : listener;
        Reflect.apply(add, this, [type, wrapped, options]);
      };
    });
    await page.goto(info.viewerUrl);
    await page.getByRole("button", { exact: true, name: "Zoom in Mermaid diagram" }).waitFor();
    await page.waitForFunction(() =>
      [...globalThis.document.querySelectorAll("img")].every((image) => image.complete && image.naturalWidth > 0)
    );
    const pending = await page
      .locator("img")
      .first()
      .evaluate((image) => {
        const output = image.closest(".media-viewer")?.querySelector("output");
        if (!output) {
          throw new Error("Expected the image zoom output");
        }
        return { fit: output.textContent, style: image.style.width, width: image.getBoundingClientRect().width };
      });
    expect(await page.evaluate(mediaFitReady, { requireFit: true }), JSON.stringify(pending)).toBe(false);
    expect(pending.style).toBe("");
    expect(pending.fit).toBe("");
    const releaseFits = () =>
      page.evaluate(() => {
        if (!globalThis.releaseImageFits) {
          throw new Error("Expected image fit release");
        }
        globalThis.releaseImageFits();
      });
    await releaseFits();
    await page.waitForFunction(mediaFitReady, { requireFit: true }, { timeout: 10_000 });
    let refreshed = false;
    // Force a real redraw after polling returns, while the replacement images await fitting.
    const baseline = await captureMediaSnapshot(page, {
      async afterReady() {
        refreshed = true;
        await page.evaluate(() => {
          if (!globalThis.holdImageFits) {
            throw new Error("Expected image fit hold");
          }
          globalThis.holdImageFits();
        });
        const changed = await page.request.post(new URL("edit-prose", ready.fixtureUrl).href);
        expect(changed.ok()).toBe(true);
        await page.getByText("External sidebar-refresh marker.", { exact: true }).waitFor();
        await page.waitForFunction(() => {
          const images = [...globalThis.document.querySelectorAll("img")];
          return (
            globalThis.document.querySelector(".mermaid svg") &&
            images.length === 2 &&
            images.every((image) => image.complete && image.naturalWidth > 0) &&
            images[0]?.style.width === ""
          );
        });
      },
    });
    expect(refreshed).toBe(true);
    expect(baseline.imageFit).toBe("100%");
    expect(baseline.imageStyle).not.toBe("");
    await releaseFits();
    await page.waitForFunction(mediaFitReady, { requireFit: true }, { timeout: 10_000 });
    const before = baseline.imageWidth;
    for (let index = 0; index < DIAGRAM_ZOOM_CLICKS; index++) {
      await page.getByRole("button", { exact: true, name: "Zoom in Mermaid diagram" }).click();
    }
    expect(
      await page
        .locator("img")
        .first()
        .evaluate((image) => image.getBoundingClientRect().width)
    ).toBe(before);
  } finally {
    const stopped = await fixture.stop();
    expect(stopped.code, stopped.stderr).toBe(0);
    expect(stopped.cleanup?.cleanup).toBe("complete");
  }
});

test("Ctrl+O and Ctrl+I step through opened files, drop forward entries after a new visit, and yield to the finder", async ({
  page,
}) => {
  const fixture = createFixture(nodePath.resolve("build/media-glance"));
  try {
    const ready = await fixture.ready;
    const info = await fixtureInfo(page, ready.fixtureUrl);
    const address = new URL(info.viewerUrl);
    address.searchParams.set("file", "zz-selected/nested/current.md");
    await page.goto(address.href);
    const title = page.locator(".file-title");
    /** @param {string} name */
    const openFromFinder = async (name) => {
      await page.getByRole("button", { exact: true, name: "Search files" }).click();
      await page.getByRole("searchbox", { name: "File name or path" }).fill(`zz-selected/nested/${name}`);
      await page
        .getByRole("option")
        .filter({ hasText: `zz-selected/nested/${name}` })
        .click();
      await expect(title).toHaveText(`zz-selected/nested/${name}`);
    };
    /**
     * @param {string} key
     * @returns {Promise<void>} The key press.
     */
    const press = (key) => page.keyboard.press(`Control+${key}`);

    await openFromFinder("hello.go");
    await openFromFinder("second.md");
    await press("o");
    await expect(title).toHaveText("zz-selected/nested/hello.go");
    await press("o");
    await expect(title).toHaveText("zz-selected/nested/current.md");
    await press("i");
    await expect(title).toHaveText("zz-selected/nested/hello.go");
    await press("i");
    await expect(title).toHaveText("zz-selected/nested/second.md");

    await press("o");
    await expect(title).toHaveText("zz-selected/nested/hello.go");
    await openFromFinder("copy.md");
    await press("i");
    await expect(title).toHaveText("zz-selected/nested/copy.md");
    await press("o");
    await expect(title).toHaveText("zz-selected/nested/hello.go");
    await press("o");
    await expect(title).toHaveText("zz-selected/nested/current.md");

    const dialog = page.getByRole("dialog", { name: "Search files" });
    await page.keyboard.press("Control+k");
    await expect(dialog).toBeVisible();
    await press("o");
    await expect(dialog).toBeVisible();
    await expect(title).toHaveText("zz-selected/nested/current.md");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await press("i");
    await expect(title).toHaveText("zz-selected/nested/hello.go");
  } finally {
    const stopped = await fixture.stop();
    expect(stopped.code, stopped.stderr).toBe(0);
    expect(stopped.cleanup?.cleanup).toBe("complete");
  }
});
