import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import nodePath from "node:path";
import { createInterface } from "node:readline";
import { expect, test } from "@playwright/test";
import { inOrder } from "./in-order.mjs";

const OWNER_DIRECTORY_MODE = 0o700;
const OWNER_FILE_MODE = 0o600;
const VIEWER_SHUTDOWN_GRACE_MS = 5000;
const EXPECTED_RETRY_COUNT = 5;
const EARLY_RETRY_TOLERANCE_MS = 300;
const LATE_RETRY_TOLERANCE_MS = 900;
const COALESCING_HOLD_MS = 600;
const COALESCING_FINAL_SETTLE_MS = 1200;
const EXPECTED_TREE_REFRESHES = 2;
const SIDEBAR_FIXTURE_ENTRY_COUNT = 120;
const SIDEBAR_ENTRY_DIGITS = 3;

const FIRST_RETRY_WAIT_MS = 1000;
const SECOND_RETRY_WAIT_MS = 2000;
const THIRD_RETRY_WAIT_MS = 4000;
const MAX_RETRY_WAIT_MS = 5000;
const SIDEBAR_SCROLL_PX = 200;
const DOCUMENT_SCROLL_PX = 500;

const repository = nodePath.resolve(import.meta.dirname, "..", "..");
const binary = nodePath.join(repository, "build", "media-glance");
// A 1 by 1 transparent PNG, enough for the viewer to treat the file as an image.
const picture = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64"
);

/**
 * @param {{root: string}} viewer
 * @param {string} name
 * @param {string | Buffer} content
 * @returns {Promise<void>} When the file is written.
 */
async function watchWrite(viewer, name, content) {
  const target = nodePath.join(viewer.root, name);
  await mkdir(nodePath.dirname(target), { recursive: true });
  await writeFile(target, content);
}

// A viewer over a fresh workspace. The workspace sits in its own scratch folder, so a test can lock that folder.
/**
 * @param {Record<string, string | Buffer>} [files]
 * @returns {Promise<{child: import("node:child_process").ChildProcessWithoutNullStreams, root: string, scratch: string, ready: unknown, stop: () => Promise<void>}>} The owned viewer.
 */
async function watchViewer(files = {}) {
  const scratch = await mkdtemp(nodePath.join(tmpdir(), "media-glance-watch-"));
  const root = nodePath.join(scratch, "workspace");
  const state = await mkdtemp(nodePath.join(tmpdir(), "media-glance-watch-state-"));
  await mkdir(root);
  await inOrder(Object.entries(files), async ([name, content]) => {
    await watchWrite({ root }, name, content);
  });
  const child = spawn(binary, ["serve", "--root", root, "--state-dir", state, "--owner-pid", String(process.pid)], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  child.stderr.resume();
  const lines = createInterface({ input: child.stdout });
  /** @type {unknown[]} */
  const readyEvent = await Promise.race([
    once(lines, "line"),
    once(child, "exit").then(() => {
      throw new Error("viewer exited before its readiness record");
    }),
  ]);
  const [line] = readyEvent;
  if (typeof line !== "string") {
    throw new TypeError("Expected a viewer readiness line");
  }
  /** @type {unknown} */
  const ready = JSON.parse(line);
  return {
    child,
    ready,
    root,
    scratch,
    async stop() {
      lines.close();
      try {
        await chmod(scratch, OWNER_DIRECTORY_MODE);
      } catch {
        // Continue stopping the child and removing its workspace even if restoring directory access failed.
      }
      if (child.exitCode === null && child.signalCode === null) {
        const exited = once(child, "exit");
        child.stdin.end();
        const killer = setTimeout(() => child.kill("SIGKILL"), VIEWER_SHUTDOWN_GRACE_MS);
        await exited;
        clearTimeout(killer);
      }
      await rm(scratch, { force: true, recursive: true });
      await rm(state, { force: true, recursive: true });
    },
  };
}

// The page address for a viewer, opening the given file when one is named.
/**
 * @param {unknown} ready
 * @param {string} [file]
 * @returns {string} The viewer address.
 */
function watchPage(ready, file = "") {
  if (typeof ready !== "object" || ready === null) {
    throw new Error("Expected a viewer readiness record");
  }
  /** @type {unknown} */
  const url = Reflect.get(ready, "url");
  if (typeof url !== "string") {
    throw new TypeError("Expected a viewer readiness URL");
  }
  const address = new URL(url);
  if (file) {
    address.searchParams.set("file", file);
  }
  return address.href;
}

// Records every request the page sends, with the time it was sent.
/**
 * @param {import("@playwright/test").Page} page
 * @returns {{url: string, at: number}[]} The recorded requests.
 */
function watchRequests(page) {
  /** @type {{url: string, at: number}[]} */
  const sent = [];
  page.on("request", (request) => sent.push({ at: Date.now(), url: request.url() }));
  return sent;
}

/**
 * @param {{url: string, at: number}[]} sent
 * @param {string} fragment
 * @returns {number} The number of matching requests.
 */
function watchCount(sent, fragment) {
  return sent.filter((request) => request.url.includes(fragment)).length;
}

// @scenario specs/behaviours/file-watching.feature: A watcher failure is shown to the reader and the browser reconnects
test("behaviour watch: a watcher failure shows its message and the page reconnects once the watcher can read", async ({
  page,
}) => {
  const viewer = await watchViewer({ "notes.md": "# Notes\n" });
  try {
    const sent = watchRequests(page);
    await page.goto(watchPage(viewer.ready, "notes.md"));
    const status = page.locator("#status");
    await expect(status).toHaveText("Live");
    // The change is made while the folder is readable. Then the parent folder loses search permission,
    // so the next reconciliation of the watched root fails, and the reconnection attempts fail too.
    await chmod(nodePath.join(viewer.root, "notes.md"), OWNER_FILE_MODE);
    await chmod(viewer.scratch, 0);
    await expect(status).toHaveText("Live update watcher failed; reconnecting", { timeout: 15_000 });
    const attempts = watchCount(sent, "api/events");
    await expect.poll(() => watchCount(sent, "api/events"), { timeout: 15_000 }).toBeGreaterThan(attempts);
    await chmod(viewer.scratch, OWNER_DIRECTORY_MODE);
    await expect(status).toHaveText("Live", { timeout: 20_000 });
  } finally {
    await viewer.stop();
  }
});

// @scenario specs/behaviours/file-watching.feature: The page refreshes and shows Live each time its stream opens
test("behaviour watch: a stream that opens again refreshes the tree and the open file", async ({ page }) => {
  const viewer = await watchViewer({
    "docs/a.md": "# A\n",
    "docs/guide.md": "# Guide\n",
  });
  try {
    const sent = watchRequests(page);
    await page.goto(watchPage(viewer.ready, "docs/guide.md"));
    await expect(page.locator("#status")).toHaveText("Live");
    const filesBefore = watchCount(sent, "api/file");
    // Expanding the folder opens a new stream, and each stream that opens refreshes the page.
    const docsFolder = page.locator("#tree .folder").filter({ hasText: /^docs$/u });
    await expect(docsFolder).toBeVisible();
    await docsFolder.click();
    await expect.poll(() => watchCount(sent, "api/file")).toBeGreaterThan(filesBefore);
    await expect(page.locator("#status")).toHaveText("Live");
  } finally {
    await viewer.stop();
  }
});

// @scenario specs/behaviours/file-watching.feature: Reconnection waits longer after each failure up to 5 seconds
test("behaviour watch: reconnections wait 1, 2, 4, 5 and 5 seconds after failures and the status reads Reconnecting", async ({
  page,
}) => {
  const viewer = await watchViewer({ "notes.md": "# Notes\n" });
  const sent = watchRequests(page);
  await page.goto(watchPage(viewer.ready, "notes.md"));
  await expect(page.locator("#status")).toHaveText("Live");
  const before = watchCount(sent, "api/events");
  // Stopping the viewer makes every later stream request fail, and the page keeps retrying.
  const killed = Date.now();
  viewer.child.kill("SIGKILL");
  await once(viewer.child, "exit");
  await expect
    .poll(() => watchCount(sent, "api/events"), { timeout: 60_000 })
    .toBeGreaterThanOrEqual(before + EXPECTED_RETRY_COUNT);
  const attempts = sent
    .filter((request) => request.url.includes("api/events"))
    .slice(before)
    .map((request) => request.at);
  // The first wait runs from the failed stream to the first retry. Each later wait runs between two retries.
  const waits = [FIRST_RETRY_WAIT_MS, SECOND_RETRY_WAIT_MS, THIRD_RETRY_WAIT_MS, MAX_RETRY_WAIT_MS, MAX_RETRY_WAIT_MS];
  const gaps = waits.map((_, index) => {
    const current = attempts[index];
    const previous = index === 0 ? killed : attempts[index - 1];
    if (current === undefined || previous === undefined) {
      throw new Error("Expected all recorded reconnection attempts");
    }
    return current - previous;
  });
  for (const [index, wait] of waits.entries()) {
    expect(gaps[index], `wait after failure ${index + 1}`).toBeGreaterThanOrEqual(wait - EARLY_RETRY_TOLERANCE_MS);
    expect(gaps[index], `wait after failure ${index + 1}`).toBeLessThanOrEqual(wait + LATE_RETRY_TOLERANCE_MS);
  }
  await expect(page.locator("#status")).toHaveText("Reconnecting…");
  await viewer.stop();
});

// @scenario specs/behaviours/file-watching.feature: Changes that arrive during a refresh cause one more refresh
test("behaviour watch: changes during a held refresh cause exactly one more refresh", async ({ page }) => {
  const viewer = await watchViewer({ "notes.md": "# Notes\n" });
  try {
    let holding = false;
    /** @type {PromiseWithResolvers<void>} */
    const { promise: gate, resolve: release } = Promise.withResolvers();
    let treeRequests = 0;
    await page.route("**/api/tree**", async (route) => {
      treeRequests += 1;
      if (holding) {
        await gate;
      }
      await route.continue();
    });
    await page.goto(watchPage(viewer.ready));
    await expect(page.locator("#status")).toHaveText("Live");
    const base = treeRequests;
    holding = true;
    await watchWrite(viewer, "one.md", "1\n");
    await expect.poll(() => treeRequests).toBe(base + 1);
    await watchWrite(viewer, "two.md", "2\n");
    await page.waitForTimeout(COALESCING_HOLD_MS);
    await watchWrite(viewer, "three.md", "3\n");
    await page.waitForTimeout(COALESCING_HOLD_MS);
    expect(treeRequests).toBe(base + 1);
    holding = false;
    release();
    await expect.poll(() => treeRequests, { timeout: 10_000 }).toBe(base + EXPECTED_TREE_REFRESHES);
    await page.waitForTimeout(COALESCING_FINAL_SETTLE_MS);
    expect(treeRequests).toBe(base + EXPECTED_TREE_REFRESHES);
  } finally {
    await viewer.stop();
  }
});

// @scenario specs/behaviours/file-watching.feature: A refresh keeps the place the reader is at
test("behaviour watch: a refresh keeps the sidebar scroll position", async ({ page }) => {
  /** @type {Record<string, string>} */
  const files = {};
  for (let index = 0; index < SIDEBAR_FIXTURE_ENTRY_COUNT; index += 1) {
    files[`entry-${String(index).padStart(SIDEBAR_ENTRY_DIGITS, "0")}.md`] = "# Entry\n";
  }
  const viewer = await watchViewer(files);
  try {
    const sent = watchRequests(page);
    await page.goto(watchPage(viewer.ready));
    await expect(page.locator("#status")).toHaveText("Live");
    const sidebar = page.locator("nav");
    await sidebar.evaluate((element) => {
      element.scrollTop = 200;
    });
    expect(await sidebar.evaluate((element) => element.scrollTop)).toBe(SIDEBAR_SCROLL_PX);
    const trees = watchCount(sent, "api/tree");
    await watchWrite(viewer, "entry-120.md", "# Entry\n");
    await expect.poll(() => watchCount(sent, "api/tree")).toBeGreaterThan(trees);
    await expect(page.locator("#tree")).toContainText("entry-120.md");
    expect(await sidebar.evaluate((element) => element.scrollTop)).toBe(SIDEBAR_SCROLL_PX);
  } finally {
    await viewer.stop();
  }
});

// @scenario specs/behaviours/file-watching.feature: A refresh keeps the place the reader is at
test("behaviour watch: a refresh keeps the document scroll position", async ({ page }) => {
  const paragraphs = Array.from({ length: 300 }, (_, index) => `Paragraph ${index} of a long document.\n`).join("\n");
  const viewer = await watchViewer({ "long.md": `# Long\n\n${paragraphs}` });
  try {
    const sent = watchRequests(page);
    await page.goto(watchPage(viewer.ready, "long.md"));
    await expect(page.locator("#status")).toHaveText("Live");
    const panel = page.locator("#panel");
    await panel.evaluate((element) => {
      element.scrollTop = 500;
    });
    const files = watchCount(sent, "api/file");
    await watchWrite(viewer, "other.md", "# Other\n");
    await expect.poll(() => watchCount(sent, "api/file")).toBeGreaterThan(files);
    await expect(page.locator("#status")).toHaveText("Live");
    expect(await panel.evaluate((element) => element.scrollTop)).toBe(DOCUMENT_SCROLL_PX);
  } finally {
    await viewer.stop();
  }
});

// @scenario specs/behaviours/file-watching.feature: A refresh keeps the place the reader is at
test("behaviour watch: a refresh keeps an image zoom level", async ({ page }) => {
  const viewer = await watchViewer({ "pic.png": picture });
  try {
    const sent = watchRequests(page);
    await page.goto(watchPage(viewer.ready, "pic.png"));
    await expect(page.getByRole("button", { name: /^Zoom in /u })).toBeVisible();
    await page.getByRole("button", { name: /^Zoom in /u }).click();
    await page.getByRole("button", { name: /^Zoom in /u }).click();
    const percent = page.locator('[aria-label="Zoom relative to fit"]');
    const zoomed = await percent.textContent();
    if (zoomed === null) {
      throw new Error("Expected the zoom percentage");
    }
    expect(zoomed).not.toBe("100%");
    const files = watchCount(sent, "api/file");
    await watchWrite(viewer, "other.md", "# Other\n");
    await expect.poll(() => watchCount(sent, "api/file")).toBeGreaterThan(files);
    await expect(page.locator("#status")).toHaveText("Live");
    await expect(percent).toHaveText(zoomed);
  } finally {
    await viewer.stop();
  }
});

// @scenario specs/behaviours/file-watching.feature: A refresh keeps the place the reader is at
test("behaviour watch: a refresh keeps an image in its expanded view", async ({ page }) => {
  const viewer = await watchViewer({ "pic.png": picture });
  try {
    const sent = watchRequests(page);
    await page.goto(watchPage(viewer.ready, "pic.png"));
    await page.getByRole("button", { name: /^Expand /u }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    const files = watchCount(sent, "api/file");
    await watchWrite(viewer, "other.md", "# Other\n");
    await expect.poll(() => watchCount(sent, "api/file")).toBeGreaterThan(files);
    await expect(page.locator("#status")).toHaveText("Live");
    await expect(page.getByRole("dialog")).toBeVisible();
  } finally {
    await viewer.stop();
  }
});

// @scenario specs/behaviours/file-watching.feature: Expanding a folder or opening a file makes its folder report changes
test("behaviour watch: a folder expanded in the explorer reports changes saved in it", async ({ page }) => {
  const viewer = await watchViewer({ "docs/a.md": "# A\n" });
  try {
    const sent = watchRequests(page);
    await page.goto(watchPage(viewer.ready));
    await expect(page.locator("#status")).toHaveText("Live");
    const docsFolder = page.locator("#tree .folder").filter({ hasText: /^docs$/u });
    await expect(docsFolder).toBeVisible();
    await docsFolder.click();
    await expect
      .poll(() => sent.some((request) => request.url.includes("api/events") && request.url.includes("docs")))
      .toBe(true);
    await expect(page.locator("#status")).toHaveText("Live");
    await watchWrite(viewer, "docs/new.md", "# New\n");
    await expect(page.locator("#tree")).toContainText("new.md", {
      timeout: 10_000,
    });
  } finally {
    await viewer.stop();
  }
});

// @scenario specs/behaviours/file-watching.feature: Expanding a folder or opening a file makes its folder report changes
test("behaviour watch: a file opened in the viewer reports changes saved in its folder", async ({ page }) => {
  const viewer = await watchViewer({ "reports/notes.md": "# Notes\n" });
  try {
    const sent = watchRequests(page);
    await page.goto(watchPage(viewer.ready, "reports/notes.md"));
    await expect(page.locator("#status")).toHaveText("Live");
    expect(
      sent.some((request) => request.url.includes("api/events") && request.url.includes("path=reports%2Fnotes.md"))
    ).toBe(true);
    const files = watchCount(sent, "api/file");
    await watchWrite(viewer, "reports/extra.md", "# Extra\n");
    await expect.poll(() => watchCount(sent, "api/file"), { timeout: 10_000 }).toBeGreaterThan(files);
  } finally {
    await viewer.stop();
  }
});
