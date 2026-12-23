import { expect, test } from "@playwright/test";
import { behaviourRenderPixel, behaviourRenderStart } from "./behaviour-render-support.mjs";
import { inOrder } from "./in-order.mjs";

/** @import { BrowserContext, Locator, Page, Route } from "@playwright/test" */

const EXPECTED_COPY_BUTTONS = 2;
const EXPECTED_DIAGRAM_NODES = 2;
const EXPECTED_RENDER_ERRORS = 2;

/** @type {Awaited<ReturnType<typeof behaviourRenderStart>>} */
let viewer;

test.beforeAll(async () => {
  viewer = await behaviourRenderStart();
});

test.afterAll(async () => {
  await viewer.stop();
});

/**
 * @param {string} file
 * @returns {string} The viewer URL for the file.
 */
function behaviourRenderAddress(file) {
  return viewer.address(file);
}

/**
 * @param {Locator} locator
 * @returns {Promise<number | false>} Whether the image is loaded.
 */
const behaviourRenderLoaded = (locator) =>
  locator.evaluate((element) => element instanceof HTMLImageElement && element.complete && element.naturalWidth);

/**
 * @param {BrowserContext} context
 * @param {Page} page
 * @returns {Promise<void>} The permission grant.
 */
const behaviourRenderGrant = (context, page) =>
  context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: new URL(viewer.url).origin,
  });

// @scenario specs/behaviours/markdown-and-code.feature: A Markdown file is shown as a rendered document
test.describe("behaviour render: notes.md and guide.markdown show their headings rendered", () => {
  /** @type {Array<[string, string]>} */
  const documents = [
    ["notes.md", "Notes heading"],
    ["guide.markdown", "Guide heading"],
  ];
  for (const [file, heading] of documents) {
    test(`${file} renders ${heading}`, async ({ page }) => {
      await page.goto(behaviourRenderAddress(file));
      await expect(page.getByRole("heading", { exact: true, name: heading })).toBeVisible();
      await expect(page.locator("article")).not.toContainText(`# ${heading}`);
    });
  }
});

// @scenario specs/behaviours/markdown-and-code.feature: Markdown renders tables task lists strikethrough and heading anchors
test("behaviour render: notes.md shows a table, a checked task, struck text and a heading anchor", async ({ page }) => {
  await page.goto(viewer.address("notes.md"));
  await expect(page.locator("article table th", { hasText: "Name" })).toBeVisible();
  await expect(page.locator("article input[type=checkbox]")).toBeChecked();
  await expect(page.locator("article del", { hasText: "struck text" })).toBeVisible();
  await expect(page.locator("article h2#plan-anchor")).toHaveText("Plan Anchor");
});

// @scenario specs/behaviours/markdown-and-code.feature: A link to another local file opens inside the viewer
test("behaviour render: a local link opens its file in the panel on the same viewer page", async ({
  page,
  context,
}) => {
  await page.goto(viewer.address("links.md"));
  await page.getByRole("link", { exact: true, name: "Plan" }).click();
  await expect(page.getByRole("heading", { exact: true, name: "Plan heading" })).toBeVisible();
  expect(context.pages()).toEqual([page]);
});

// @scenario specs/behaviours/markdown-and-code.feature: A local link resolves from its document or from the workspace root
test.describe("behaviour render: links from docs/guide.md open plan.md and notes/todo.md", () => {
  /** @type {Array<[string, string]>} */
  const links = [
    ["Up", "plan.md"],
    ["Root", "notes/todo.md"],
  ];
  for (const [name, target] of links) {
    test(`${name} opens ${target}`, async ({ page }) => {
      await page.goto(behaviourRenderAddress("docs/guide.md"));
      await page.getByRole("link", { exact: true, name }).click();
      await expect(page.locator(".file-title")).toHaveText(target);
    });
  }
});

// @scenario specs/behaviours/markdown-and-code.feature: A link with a javascript scheme has an empty href
test("behaviour render: a javascript link renders with an empty href", async ({ page }) => {
  await page.goto(viewer.address("links.md"));
  await expect(page.getByRole("link", { exact: true, name: "Bad" })).toHaveAttribute("href", "");
});

// @scenario specs/behaviours/markdown-and-code.feature: HTTP and HTTPS links open in a new tab without a referrer
test("behaviour render: HTTP and HTTPS links open a new tab with no opener or referrer", async ({ page, context }) => {
  /** @type {string[]} */
  const referrers = [];
  /** @param {Route} route */
  const external = async (route) => {
    referrers.push(route.request().headers().referer ?? "");
    await route.fulfill({
      body: "<!doctype html><title>External fixture</title><h1>External</h1>",
      contentType: "text/html",
    });
  };
  await context.route("http://docs.example.org/**", external);
  await context.route("https://docs.example.org/**", external);
  await page.goto(viewer.address("links.md"));
  await inOrder(["Read over HTTP", "Read over HTTPS"], async (name) => {
    const link = page.getByRole("link", { exact: true, name });
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    const opened = context.waitForEvent("page");
    await link.click();
    const other = await opened;
    await other.waitForLoadState("domcontentloaded");
    expect(
      await other.evaluate(() => ({
        openerIsNull: window.opener === null,
        referrer: document.referrer,
      }))
    ).toEqual({ openerIsNull: true, referrer: "" });
    await other.close();
  });
  expect(referrers).toEqual(["", ""]);
});

// @scenario specs/behaviours/markdown-and-code.feature: A mailto link keeps its normal mail behaviour
test("behaviour render: a mailto link keeps its address and opens no new tab", async ({ page }) => {
  await page.goto(viewer.address("links.md"));
  const link = page.getByRole("link", { exact: true, name: "Mail" });
  await expect(link).toHaveAttribute("href", "mailto:team@example.org");
  await expect(link).not.toHaveAttribute("target", "_blank");
});

// @scenario specs/behaviours/markdown-and-code.feature: A local image loads from the workspace relative to its document
test("behaviour render: the local image loads from the workspace file beside the document folder", async ({ page }) => {
  await page.goto(viewer.address("docs/guide.md"));
  const image = page.locator('article img[alt="Logo"]');
  await expect(image).toHaveAttribute("src", /path=img%2Flogo\.png/u);
  await expect.poll(() => behaviourRenderLoaded(image)).toBe(1);
});

// @scenario specs/behaviours/markdown-and-code.feature: A remote image loads from its own host
test("behaviour render: a remote image is requested from its own host", async ({ page, context }) => {
  /** @type {string[]} */
  const hosts = [];
  await context.route("https://images.example.org/**", async (route) => {
    hosts.push(new URL(route.request().url()).hostname);
    await route.fulfill({
      body: behaviourRenderPixel,
      contentType: "image/png",
    });
  });
  await page.goto(viewer.address("links.md"));
  const image = page.locator('article img[alt="Remote"]');
  await expect.poll(() => behaviourRenderLoaded(image)).toBe(1);
  expect(new Set(hosts)).toEqual(new Set(["images.example.org"]));
});

// @scenario specs/behaviours/markdown-and-code.feature: Images in a Markdown document load lazily
test("behaviour render: document images are marked to load lazily", async ({ page, context }) => {
  await context.route("https://images.example.org/**", (route) => route.abort());
  await page.goto(viewer.address("links.md"));
  await expect(page.locator('article img[alt="Remote"]')).toHaveAttribute("loading", "lazy");
});

// @scenario specs/behaviours/markdown-and-code.feature: A recognised source file is shown with syntax highlighting
test("behaviour render: main.go is shown highlighted as Go", async ({ page }) => {
  await page.goto(viewer.address("main.go"));
  await expect(page.locator("pre.chroma code.language-Go")).toBeVisible();
});

// @scenario specs/behaviours/markdown-and-code.feature: Fenced code is highlighted only for a known language
test("behaviour render: fenced go is highlighted and an unknown language stays plain", async ({ page }) => {
  await page.goto(viewer.address("fences.md"));
  await expect(page.locator("article pre.chroma")).toHaveCount(1);
  const plain = page.locator("article pre > code.language-no-such-language");
  await expect(plain).toHaveCount(1);
  expect(await plain.textContent()).toBe("<safe>\n");
});

// @scenario specs/behaviours/markdown-and-code.feature: Highlighting keeps every character including CRLF line endings
test("behaviour render: highlighted main.go keeps its CRLF line endings", async ({ page }) => {
  await page.goto(viewer.address("main.go"));
  const code = page.locator("pre code").first();
  await expect(code).toBeVisible();
  expect(await code.textContent()).toBe('package main\r\n\r\nfunc main() {\r\n\tprintln("hello")\r\n}\r\n');
});

// @scenario specs/behaviours/markdown-and-code.feature: Source files over the 128 KiB highlighting limit stay plain text
test("behaviour render: a file of exactly 128 KiB is highlighted and one byte more is plain", async ({ page }) => {
  await page.goto(viewer.address("exact.go"));
  await expect(page.locator("pre.chroma")).toHaveCount(1);
  await page.goto(viewer.address("over.go"));
  await expect(page.locator("pre code")).toHaveCount(1);
  await expect(page.locator("pre.chroma")).toHaveCount(0);
});

// @scenario specs/behaviours/markdown-and-code.feature: A source file that is not valid UTF-8 is offered only as a download
test("behaviour render: a source file that is not valid UTF-8 says it is available to download", async ({ page }) => {
  await page.goto(viewer.address("binary.go"));
  await expect(page.getByText("This file is available to download.", { exact: true })).toBeVisible();
});

// @scenario specs/behaviours/markdown-and-code.feature: Later fenced code stays plain once the document budget is used up
test("behaviour render: a 16 KiB fence after the 120 KiB one stays plain text", async ({ page }) => {
  await page.goto(viewer.address("budget.md"));
  await expect(page.locator("article pre.chroma")).toHaveCount(1);
  await expect(page.locator("article pre > code.language-go")).toHaveCount(1);
});

// @scenario specs/behaviours/markdown-and-code.feature: Code blocks and plain text previews have a Copy button
test("behaviour render: fenced code and plain text previews have a Copy button", async ({ page }) => {
  await page.goto(viewer.address("fences.md"));
  await expect(page.getByRole("button", { exact: true, name: "Copy code" })).toHaveCount(EXPECTED_COPY_BUTTONS);
  await page.goto(viewer.address("notes.txt"));
  await expect(page.getByRole("button", { exact: true, name: "Copy code" })).toHaveCount(1);
});

// @scenario specs/behaviours/markdown-and-code.feature: Copy puts the exact text on the clipboard with tabs and newlines kept
test("behaviour render: Copy puts the exact two lines with the tab and newline on the clipboard", async ({
  page,
  context,
}) => {
  await behaviourRenderGrant(context, page);
  await page.goto(viewer.address("copy.md"));
  await page.getByRole("button", { exact: true, name: "Copy code" }).click();
  await expect(page.locator("pre [role=status]")).toHaveText("Copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('GET /notes?x=1&y=2\n\t{"label":"<safe>"}\n');
});

// @scenario specs/behaviours/markdown-and-code.feature: Copy reports whether the clipboard accepted the text
test("behaviour render: Copy shows Copied when accepted and Copy failed when refused", async ({ page, context }) => {
  await behaviourRenderGrant(context, page);
  await page.goto(viewer.address("copy.md"));
  const button = page.getByRole("button", { exact: true, name: "Copy code" });
  await button.click();
  await expect(page.locator("pre [role=status]")).toHaveText("Copied");
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => {
      throw new Error("refused");
    };
  });
  await button.click();
  await expect(page.locator("pre [role=status]")).toHaveText("Copy failed");
});

// @scenario specs/behaviours/markdown-and-code.feature: The Copy button is disabled while a copy is pending
test("behaviour render: the Copy button is disabled while the clipboard has not answered", async ({ page }) => {
  await page.goto(viewer.address("copy.md"));
  await page.evaluate(() => {
    navigator.clipboard.writeText = () => {
      /** @type {PromiseWithResolvers<void>} */
      const pending = Promise.withResolvers();
      return pending.promise;
    };
  });
  const button = page.getByRole("button", { exact: true, name: "Copy code" });
  await button.click();
  await expect(button).toBeDisabled();
});

// @scenario specs/behaviours/markdown-and-code.feature: Inline code and Mermaid diagrams have no Copy button
test("behaviour render: inline code and a mermaid diagram have no Copy button", async ({ page }) => {
  await page.goto(viewer.address("inline.md"));
  await expect(page.locator(".mermaid svg")).toBeVisible();
  await expect(page.locator("[data-copy-code]")).toHaveCount(0);
});

// @scenario specs/behaviours/mermaid.feature: A fenced mermaid block is shown as a rendered diagram
test("behaviour render: a fenced mermaid block is drawn as an svg diagram", async ({ page }) => {
  await page.goto(viewer.address("diagram.md"));
  await expect(page.locator(".mermaid svg g.node")).toHaveCount(EXPECTED_DIAGRAM_NODES);
});

// @scenario specs/behaviours/mermaid.feature: A page without a diagram does not load the diagram renderer
test("behaviour render: a page without a diagram never requests the diagram renderer", async ({ page }) => {
  /** @type {string[]} */
  const requested = [];
  page.on("request", (request) => {
    if (request.url().includes("mermaid.esm")) {
      requested.push(request.url());
    }
  });
  await page.goto(viewer.address("no-diagram.md"));
  await expect(page.locator("article h1")).toHaveText("Plain page");
  expect(requested).toEqual([]);
});

// @scenario specs/behaviours/mermaid.feature: Diagrams are rendered at the Mermaid strict security level
test("behaviour render: an injected handler in a diagram label does not run", async ({ page }) => {
  await page.goto(viewer.address("strict.md"));
  await expect(page.locator(".mermaid svg")).toBeVisible();
  expect(await page.evaluate(() => globalThis.mgRenderPwned === true)).toBe(false);
  await expect(page.locator(".mermaid svg [onerror]")).toHaveCount(0);
});

// @scenario specs/behaviours/mermaid.feature: Diagram labels are drawn in semibold Source Sans 3
test("behaviour render: diagram labels are drawn in Source Sans 3 at weight 600", async ({ page }) => {
  await page.goto(viewer.address("diagram.md"));
  await expect
    .poll(() =>
      page.evaluate(() => {
        const label = [...document.querySelectorAll(".mermaid .nodeLabel")].find((element) =>
          element.textContent.includes("Start")
        );
        if (!label) {
          return null;
        }
        const computed = getComputedStyle(label);
        return { family: computed.fontFamily, weight: computed.fontWeight };
      })
    )
    .toEqual({
      family: expect.stringContaining("Source Sans 3"),
      weight: "600",
    });
});

// @scenario specs/behaviours/mermaid.feature: Diagram text colour follows the light or dark theme
test.describe("behaviour render: diagram text follows the light and dark theme", () => {
  /** @type {Array<["light" | "dark", string]>} */
  const colours = [
    ["light", "rgb(36, 41, 47)"],
    ["dark", "rgb(224, 232, 242)"],
  ];
  for (const [mode, colour] of colours) {
    test(`${mode} diagram text is ${colour}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: mode });
      await page.goto(behaviourRenderAddress("diagram.md"));
      const label = page.locator(".mermaid .nodeLabel", { hasText: "Start" });
      await expect(label).toBeVisible();
      await expect.poll(() => label.evaluate((element) => getComputedStyle(element).color)).toBe(colour);
    });
  }
});

// @scenario specs/behaviours/mermaid.feature: A diagram that cannot be drawn shows the render error and its source
test("behaviour render: an invalid diagram shows the render error and its source", async ({ page }) => {
  await page.goto(viewer.address("broken.md"));
  await expect(page.locator(".mermaid p.error")).toContainText("Diagram could not be rendered");
  await expect(page.locator(".mermaid")).toContainText("not a diagram !!!");
});

// @scenario specs/behaviours/mermaid.feature: Every diagram shows the load error when the diagram renderer cannot load
test("behaviour render: every diagram shows the load error when the renderer module cannot load", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.route("**/vendor/mermaid.esm.min.mjs", (route) => route.abort());
  await page.goto(viewer.address("diagrams2.md"));
  const errors = page.locator(".mermaid p.error");
  await expect(errors).toHaveCount(EXPECTED_RENDER_ERRORS);
  await expect
    .poll(() => errors.first().evaluate((element) => getComputedStyle(element).color))
    .toBe("rgb(161, 40, 50)");
  await expect(page.locator(".mermaid svg")).toHaveCount(0);
});

// @scenario specs/behaviours/mermaid.feature: A math label written in Mermaid syntax is set in STIX Two Math
test("behaviour render: a Mermaid math label is set in STIX Two Math", async ({ page }) => {
  await page.goto(viewer.address("math.md"));
  await expect
    .poll(async () => {
      const families = await page.evaluate(() =>
        [...document.querySelectorAll(".mermaid math")].map((element) => getComputedStyle(element).fontFamily)
      );
      return families.length > 0 && families.every((family) => family.includes("STIX Two Math"));
    })
    .toBe(true);
});

// @scenario specs/behaviours/mermaid.feature: Dollar sign math in ordinary Markdown is shown as written
test("behaviour render: dollar sign math in ordinary Markdown is shown as written", async ({ page }) => {
  await page.goto(viewer.address("dollar.md"));
  await expect(page.locator("article")).toContainText("Formula $x^2$ here.");
  await expect(page.locator("article math")).toHaveCount(0);
});
