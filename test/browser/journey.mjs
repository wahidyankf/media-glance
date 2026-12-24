import { inOrder, repeatInOrder } from "./in-order.mjs";
/** @import { Locator, Page } from "@playwright/test" */

const FIXTURE_PORT_MIN = 57_300;
const FIXTURE_PORT_MAX = 57_399;

const EXPECTED_MEDIA_VIEWER_COUNT = 3;
const INITIAL_DIAGRAM_ZOOM_CLICKS = 5;
const MINIMUM_DIAGRAM_GROWTH_FACTOR = 3;
const MAX_ZOOM_OUT_ATTEMPTS = 12;
const MAX_ZOOM_IN_ATTEMPTS = 20;
const NAVIGATION_INTERCEPT_WAIT_MS = 5000;
const MINIMUM_TARGET_SIZE_PX = 44;
const NARROW_VIEWPORT_WIDTH_PX = 600;

/** @typedef {{viewerUrl: string, type: string, version: number, runId: string, initialFile: string}} FixtureInfo */

/**
 * @param {unknown} info
 * @returns {info is FixtureInfo} Whether the response has the declared fixture fields.
 */
function isFixtureInfo(info) {
  return (
    typeof info === "object" &&
    info !== null &&
    "viewerUrl" in info &&
    typeof info.viewerUrl === "string" &&
    "type" in info &&
    typeof info.type === "string" &&
    "version" in info &&
    typeof info.version === "number" &&
    "runId" in info &&
    typeof info.runId === "string" &&
    "initialFile" in info &&
    typeof info.initialFile === "string"
  );
}

/**
 * @param {unknown} info
 * @param {URL} fixture
 * @returns {asserts info is FixtureInfo} The validated fixture information.
 */
export function validateFixture(info, fixture) {
  if (fixture.hostname !== "127.0.0.1") {
    throw new Error("Expected loopback synthetic fixture");
  }
  if (!isFixtureInfo(info)) {
    throw new Error("Fixture ownership or viewer boundary invalid");
  }
  const viewer = new URL(info.viewerUrl);
  if (
    info.type !== "owned-media-viewer-browser-fixture" ||
    info.version !== 1 ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(info.runId) ||
    viewer.protocol !== "http:" ||
    viewer.hostname !== "127.0.0.1" ||
    Number(viewer.port) < FIXTURE_PORT_MIN ||
    Number(viewer.port) > FIXTURE_PORT_MAX ||
    !/^\/v\/[0-9a-f]{64}\/$/u.test(viewer.pathname) ||
    [...viewer.searchParams.keys()].length !== 1 ||
    viewer.searchParams.get("file") !== info.initialFile ||
    viewer.hash ||
    info.initialFile !== "zz-selected/nested/current.md"
  ) {
    throw new Error("Fixture ownership or viewer boundary invalid");
  }
}

export function mediaFitReady({ requireFit = false, snapshot = false } = {}) {
  const expectedMediaViewers = 3;
  const minimumImageFitHeightPx = 120;
  const maximumImageFitViewportRatio = 0.7;
  /**
   * @param {HTMLImageElement} candidate - One image in a media viewer.
   * @returns {boolean} Whether the image has loaded, shows a readout, and meets the fit when one is required.
   */
  const imageReady = (candidate) => {
    const wrapper = candidate.closest(".media-viewer");
    if (!wrapper) {
      return false;
    }
    const percent = wrapper.querySelector("output")?.textContent;
    const width = Number(candidate.style.width.replace(/px$/u, ""));
    const height = Number(candidate.style.height.replace(/px$/u, ""));
    if (!candidate.complete || !candidate.naturalWidth || !percent || !(width > 0 && height > 0)) {
      return false;
    }
    if (!requireFit) {
      return true;
    }
    const viewport = wrapper.querySelector(".media-viewport");
    if (!viewport) {
      return false;
    }
    const fit = Math.min(
      1,
      viewport.clientWidth / candidate.naturalWidth,
      Math.max(minimumImageFitHeightPx, window.innerHeight * maximumImageFitViewportRatio) / candidate.naturalHeight
    );
    const fittedStyle = document.createElement("div").style;
    fittedStyle.width = `${candidate.naturalWidth * fit}px`;
    fittedStyle.height = `${candidate.naturalHeight * fit}px`;
    return (
      percent === "100%" && candidate.style.width === fittedStyle.width && candidate.style.height === fittedStyle.height
    );
  };
  const ready =
    document.querySelectorAll(".media-viewer").length === expectedMediaViewers &&
    [...document.querySelectorAll("img")].every((candidate) => imageReady(candidate));
  const selected = document.querySelector('[aria-current="page"]');
  const nav = document.querySelector("nav");
  const panel = document.querySelector("#panel");
  const article = document.querySelector("article");
  const documentElement = document.querySelector(".document");
  const image = document.querySelector("img");
  const imageOutput = image?.closest(".media-viewer")?.querySelector("output");
  const diagram = document.querySelector(".mermaid svg");
  /** @type {CSSStyleRule | undefined} */
  let documentRule;
  for (const sheet of document.styleSheets) {
    for (const rule of sheet.cssRules) {
      if (documentRule === undefined && rule instanceof CSSStyleRule && rule.selectorText === ".document") {
        documentRule = rule;
      }
    }
  }
  const snapshotOf = () => {
    if (
      !selected ||
      !nav ||
      !panel ||
      !article ||
      !documentElement ||
      !image ||
      !imageOutput ||
      !diagram ||
      !(documentRule instanceof CSSStyleRule)
    ) {
      throw new Error("Expected complete media snapshot fixture");
    }
    const item = selected.getBoundingClientRect();
    const bounds = nav.getBoundingClientRect();
    return {
      declaredWidth: documentRule.style.maxWidth,
      diagramWidth: diagram.getBoundingClientRect().width,
      font: getComputedStyle(article).fontSize,
      imageFit: imageOutput.textContent,
      imageStyle: image.style.width,
      imageWidth: image.getBoundingClientRect().width,
      maxWidth: getComputedStyle(documentElement).maxWidth,
      panelScroll: panel.scrollTop,
      selected: selected.textContent,
      sidebarScroll: nav.scrollTop,
      visible: item.top >= bounds.top && item.bottom <= bounds.bottom,
    };
  };
  if (!ready || !snapshot) {
    return ready;
  }
  return snapshotOf();
}

/**
 * @param {{waitForFunction: (fn: typeof mediaFitReady, arg: {requireFit: true, snapshot: true},
 *   options: {timeout: number}) => Promise<{jsonValue: () => Promise<ReturnType<typeof mediaFitReady>>, dispose: () => Promise<void>}>}} page
 * @param {{afterReady?: () => Promise<void>}} [options]
 * @returns {Promise<Exclude<ReturnType<typeof mediaFitReady>, boolean>>} The captured snapshot.
 */
export async function captureMediaSnapshot(page, options = {}) {
  // Capture in the readiness poll: SSE can replace fitted media before a separate read.
  const snapshot = await page.waitForFunction(mediaFitReady, { requireFit: true, snapshot: true }, { timeout: 10_000 });
  try {
    if (options.afterReady) {
      await options.afterReady();
    }
    /** @type {ReturnType<typeof mediaFitReady>} */
    const value = await snapshot.jsonValue();
    if (typeof value !== "object") {
      throw new TypeError("Expected a media snapshot object");
    }
    return value;
  } finally {
    await snapshot.dispose();
  }
}

/**
 * Presses a control until it is disabled, or until the attempts run out.
 * @param {() => Promise<boolean>} isDisabled - Whether the control refuses another press.
 * @param {() => Promise<void>} press - Presses the control once.
 * @param {number} attempts - How many presses remain to try.
 * @returns {Promise<void>} Settles once no press is left to make.
 */
async function pressUntilDisabled(isDisabled, press, attempts) {
  if (attempts <= 0 || (await isDisabled())) {
    return;
  }
  await press();
  await pressUntilDisabled(isDisabled, press, attempts - 1);
}

/**
 * @param {unknown} condition - Whether the check holds.
 * @param {string} message - What failed when it does not.
 */
const assert = (condition, message) => {
  if (!condition) {
    throw new Error(message);
  }
};

/** @param {Page} page */
export async function requireNativeMathML(page) {
  await page.locator(".mermaid math").first().waitFor({
    state: "attached",
    timeout: 10_000,
  });
}

/**
 * @param {Page} page
 * @returns {Promise<{outcomes: unknown[], verdict: string}>} The recorded outcomes and the verdict.
 */
export async function mediaViewerBrowserSpec(page) {
  // The supplied tab must point at our synthetic fixture controller, never a user's workspace.
  const fixture = new URL(page.url());
  if (fixture.hostname !== "127.0.0.1") {
    throw new Error("Expected loopback synthetic fixture tab");
  }
  const infoResponse = await page.request.get(new URL("info", fixture).href);
  if (!infoResponse.ok()) {
    throw new Error("Synthetic fixture controller unavailable");
  }
  /** @type {unknown} */
  const info = await infoResponse.json();
  validateFixture(info, fixture);
  const browser = page.context().browser();
  if (!browser) {
    throw new Error("Expected an attached browser");
  }
  const context = await browser.newContext({ viewport: { height: 1100, width: 1640 } });
  const test = await context.newPage();
  const outcomes = [];
  /**
   * @param {string} file
   * @returns {string} The viewer address focused on this file.
   */
  const address = (file) => {
    const url = new URL(info.viewerUrl);
    url.searchParams.set("file", `zz-selected/nested/${file}`);
    return url.href;
  };
  /**
   * @param {string} name
   * @returns {Locator} The named button in the viewer.
   */
  const button = (name) => test.getByRole("button", { exact: true, name });
  /** @param {string} operation */
  const mutate = async (operation) => {
    const response = await context.request.post(new URL(operation, fixture).href);
    assert(response.ok(), `Fixture mutation failed: ${operation}`);
  };
  const ready = async (requireFit = false) => {
    await button("Zoom in Mermaid diagram").waitFor();
    await test.waitForFunction(mediaFitReady, { requireFit }, { timeout: 10_000 });
  };
  try {
    await test.goto(info.viewerUrl);
    const initial = await captureMediaSnapshot(test);
    assert(
      initial.selected === "current.md" && initial.visible && initial.sidebarScroll > 0,
      "Initial current file must be revealed in nested sidebar"
    );
    assert(
      initial.panelScroll === 0 && initial.font === "16px" && initial.declaredWidth === "123ch",
      "Content width/font or initial document position changed"
    );
    await repeatInOrder(INITIAL_DIAGRAM_ZOOM_CLICKS, async () => {
      await button("Zoom in Mermaid diagram").click();
    });
    const zoom = await test.evaluate(() => {
      const viewport = document.querySelector(".mermaid .media-viewport");
      const svg = viewport?.querySelector("svg");
      const article = document.querySelector("article");
      const image = document.querySelector("img");
      if (!viewport || !svg || !article || !image) {
        throw new Error("Expected zoom fixture elements");
      }
      viewport.scrollLeft = viewport.scrollWidth;
      viewport.scrollTop = viewport.scrollHeight;
      return {
        font: getComputedStyle(article).fontSize,
        imageStyle: image.style.width,
        imageWidth: image.getBoundingClientRect().width,
        left: viewport.scrollLeft,
        maximumLeft: viewport.scrollWidth - viewport.clientWidth,
        maximumTop: viewport.scrollHeight - viewport.clientHeight,
        top: viewport.scrollTop,
        width: svg.getBoundingClientRect().width,
      };
    });
    assert(
      zoom.width > initial.diagramWidth * MINIMUM_DIAGRAM_GROWTH_FACTOR &&
        zoom.left > 0 &&
        zoom.left === zoom.maximumLeft &&
        zoom.top === zoom.maximumTop,
      "Enlarged diagram must grow and expose its far edges"
    );
    assert(
      zoom.font === initial.font && zoom.imageWidth === initial.imageWidth,
      `Diagram zoom changed other content: ${JSON.stringify({ initial, zoom })}`
    );
    await button("Zoom out Mermaid diagram").click();
    assert((await test.locator(".mermaid output").textContent()) === "244%", "Zoom out must reduce actual zoom");
    await button("Fit Mermaid diagram").click();
    const fitted = await test.locator(".mermaid .media-viewport").evaluate((viewport) => {
      const output = viewport.previousElementSibling?.querySelector("output");
      const svg = viewport.querySelector("svg");
      if (!output || !svg) {
        throw new Error("Expected fitted diagram controls");
      }
      return {
        left: viewport.scrollLeft,
        percent: output.textContent,
        top: viewport.scrollTop,
        viewportWidth: viewport.clientWidth,
        width: svg.getBoundingClientRect().width,
      };
    });
    assert(
      fitted.percent === "100%" && fitted.left === 0 && fitted.top === 0 && fitted.width <= fitted.viewportWidth + 1,
      "Fit must reset scale and pan"
    );
    await pressUntilDisabled(
      () => button("Zoom out Mermaid diagram").isDisabled(),
      () => button("Zoom out Mermaid diagram").click(),
      MAX_ZOOM_OUT_ATTEMPTS
    );
    assert(
      (await button("Zoom out Mermaid diagram").isDisabled()) &&
        (await test.locator(".mermaid output").textContent()) === "25%",
      "Minimum zoom must stop at 25 percent"
    );
    await pressUntilDisabled(
      () => button("Zoom in Mermaid diagram").isDisabled(),
      () => button("Zoom in Mermaid diagram").click(),
      MAX_ZOOM_IN_ATTEMPTS
    );
    assert(
      (await button("Zoom in Mermaid diagram").isDisabled()) &&
        (await test.locator(".mermaid output").textContent()) === "800%",
      "Maximum zoom must stop at 800 percent"
    );
    await button("Fit Mermaid diagram").click();
    outcomes.push({
      charter: "Specific-media zoom and pan",
      initial,
      outcome: "passed",
      zoom,
    });

    await test.locator("#panel").evaluate((panel) => {
      panel.scrollTop = 350;
    });
    const scrollBefore = await test.locator("#panel").evaluate((panel) => panel.scrollTop);
    await button("Expand Wide PNG").click();
    assert((await test.getByRole("dialog").count()) === 1, "Expand must show one modal dialog");
    assert(
      (await test.evaluate(() => document.activeElement?.getAttribute("aria-label"))) === "Close expanded view",
      "Expanded view must receive keyboard focus"
    );
    await test.keyboard.press("Tab");
    assert(
      await test.evaluate(() => document.querySelector(".media-dialog")?.contains(document.activeElement)),
      "Tab must remain in expanded dialog"
    );
    await test.keyboard.press("Escape");
    assert((await test.getByRole("dialog").count()) === 0, "Escape must dismiss expanded view");
    assert(
      (await test.evaluate(() => document.activeElement?.getAttribute("aria-label"))) === "Expand Wide PNG",
      "Close must return focus to invoking control"
    );
    assert(
      (await test.locator("#panel").evaluate((panel) => panel.scrollTop)) === scrollBefore,
      "Expand and close must preserve document scroll"
    );
    await button("Zoom in Wide PNG").click();
    await button("Expand Wide PNG").click();
    await mutate("edit-image");
    await test.waitForFunction(() => {
      const image = document.querySelector(".media-dialog img");
      if (!(image instanceof HTMLImageElement)) {
        return false;
      }
      if (!image.complete || !image.naturalWidth) {
        return false;
      }
      const canvas = document.createElement("canvas");
      canvas.width = 1;
      canvas.height = 1;
      const drawing = canvas.getContext("2d");
      if (!drawing) {
        return false;
      }
      drawing.drawImage(image, 0, 0, 1, 1);
      const expectedEditedImageRed = 187;
      return drawing.getImageData(0, 0, 1, 1).data[0] === expectedEditedImageRed;
    });
    assert(
      (await test.locator(".media-dialog output").textContent()) === "125%",
      "Expanded image refresh must preserve zoom"
    );
    await button("Close expanded view").click();
    await button("Zoom in Mermaid diagram").click();
    await button("Expand Mermaid diagram").click();
    await mutate("edit-diagram");
    await test.waitForFunction(() =>
      document.querySelector(".media-dialog svg")?.textContent.includes("externally_updated_field")
    );
    assert(
      (await test.locator(".media-dialog output").textContent()) === "125%",
      "Edited expanded diagram must preserve zoom"
    );
    await test.keyboard.press("Escape");
    await test.locator("nav").evaluate((nav) => {
      nav.scrollTop = 0;
    });
    const keptZoom = await test.locator(".mermaid output").textContent();
    await mutate("edit-prose");
    await test.getByText("External sidebar-refresh marker.", { exact: true }).waitFor();
    await ready();
    assert(
      (await test.locator("nav").evaluate((nav) => nav.scrollTop)) === 0,
      "Live refresh must not pull sidebar back to selected file"
    );
    assert(
      (await test.locator(".mermaid output").textContent()) === keptZoom,
      "Prose save must preserve existing diagram zoom"
    );
    outcomes.push({
      charter: "Expanded keyboard lifecycle and external saved files",
      outcome: "passed",
      preservedZoom: keptZoom,
      scrollBefore,
    });

    await inOrder(["large.svg", "large.png", "second.md"], async (file) => {
      await test.goto(address(file));
      const label = file === "second.md" ? "Second image" : file;
      await button(`Zoom in ${label}`).waitFor();
      await test.waitForFunction(() => (document.querySelector("img")?.naturalWidth ?? 0) > 0);
      await button(`Zoom in ${label}`).click();
      await button(`Expand ${label}`).click();
      await test.keyboard.press("Escape");
      await button(`Fit ${label}`).click();
      assert(
        (await test.locator('[aria-current="page"]').textContent()) === file,
        "Reopened same server must select requested focused file"
      );
    });
    await test.goto(address("math.md"));
    await button("Zoom in Mermaid diagram").waitFor();
    await requireNativeMathML(test);
    await test.goto(address("broken.md"));
    await test.getByText(/Diagram could not be rendered:/u).waitFor();
    assert((await test.locator(".media-viewer").count()) === 0, "Invalid diagram must not leave zoom controls");
    await test.goto(address("current.md"));
    await ready();
    /** @type {PromiseWithResolvers<void>} */
    const gate = Promise.withResolvers();
    /** @type {PromiseWithResolvers<void>} */
    const seen = Promise.withResolvers();
    const secondRoute = "**/api/file?path=zz-selected%2Fnested%2Fsecond.md";
    await test.route(secondRoute, async (route) => {
      seen.resolve();
      await gate.promise;
      await route.continue();
    });
    await button("second.md").click();
    await Promise.race([
      seen.promise,
      test.waitForTimeout(NAVIGATION_INTERCEPT_WAIT_MS).then(() => {
        throw new Error("Delayed navigation was not intercepted within 5 seconds");
      }),
    ]);
    await button("current.md").click();
    await ready();
    const response = test.waitForResponse((url) =>
      url.url().includes("api/file?path=zz-selected%2Fnested%2Fsecond.md")
    );
    gate.resolve();
    await response;
    await test.unroute(secondRoute);
    assert(
      (await test.locator(".file-title").textContent()) === "zz-selected/nested/current.md",
      "Delayed old navigation response must not replace current file"
    );
    assert(
      (await test.locator(".media-viewer").count()) === EXPECTED_MEDIA_VIEWER_COUNT &&
        (await test.getByRole("dialog").count()) === 0,
      "Navigation must remove stale controls/modal"
    );
    outcomes.push({
      charter: "Standalone assets, errors, and out-of-order navigation",
      outcome: "passed",
    });

    await test.setViewportSize({ height: 800, width: NARROW_VIEWPORT_WIDTH_PX });
    const narrow = await test.evaluate(() => {
      const article = document.querySelector("article");
      if (!article) {
        throw new Error("Expected document article");
      }
      return {
        body: document.body.scrollWidth,
        buttons: [...document.querySelectorAll(".media-toolbar button")].map((control) => ({
          height: control.getBoundingClientRect().height,
          width: control.getBoundingClientRect().width,
        })),
        font: getComputedStyle(article).fontSize,
        viewport: innerWidth,
      };
    });
    assert(
      narrow.body === narrow.viewport && narrow.font === "16px",
      "Narrow screen must keep document within viewport and font size"
    );
    assert(
      narrow.buttons.every(
        (control) => control.width >= MINIMUM_TARGET_SIZE_PX && control.height >= MINIMUM_TARGET_SIZE_PX
      ),
      "Media controls need accessible target sizes"
    );
    await button("Expand Mermaid diagram").click();
    assert(
      (await test.getByRole("dialog").evaluate((dialog) => dialog.getBoundingClientRect().width)) <=
        NARROW_VIEWPORT_WIDTH_PX,
      "Expanded media must fit narrow viewport"
    );
    await test.keyboard.press("Escape");
    outcomes.push({
      charter: "Responsive content and controls",
      narrow,
      outcome: "passed",
    });
    return { outcomes, verdict: "passed" };
  } finally {
    await context.close();
  }
}
