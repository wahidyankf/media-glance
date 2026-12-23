import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import nodePath from "node:path";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import { goaAt, goaStart } from "./behaviour-serve-support.mjs";
import { inOrder } from "./in-order.mjs";

const execFileAsync = promisify(execFile);
const excludedFolders = [".git", "node_modules", ".cache", "worktrees"];

const HTTP_NOT_FOUND = 404;
const PREVIEW_LIMIT_MIB = 2;
const BYTES_PER_MIB = 1_048_576;

/**
 * @param {string | undefined} policy
 * @param {string} name
 * @returns {string[]} The sources for the requested directive.
 */
function directiveSources(policy, name) {
  if (policy === undefined) {
    throw new Error("Expected a content security policy");
  }
  const found = policy
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.split(/\s+/u)[0] === name);
  return found ? found.split(/\s+/u).slice(1) : [];
}

/** @param {Record<string, string>} headers */
function expectSafetyHeaders(headers) {
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["cache-control"]).toBe("no-store");
  expect(headers["referrer-policy"]).toBe("no-referrer");
}

/**
 * @param {unknown} result
 * @returns {string[]} The paths reported by the search endpoint.
 */
function searchPaths(result) {
  if (typeof result !== "object" || result === null) {
    throw new TypeError("Expected a search result object");
  }
  /** @type {unknown} */
  const entries = Reflect.get(result, "entries");
  if (!Array.isArray(entries)) {
    throw new TypeError("Expected search result entries");
  }
  /**
   * @param {unknown} entry
   * @returns {string} The entry path.
   */
  const entryPath = (entry) => {
    if (typeof entry !== "object" || entry === null) {
      throw new TypeError("Expected a search result entry");
    }
    /** @type {unknown} */
    const path = Reflect.get(entry, "path");
    if (typeof path !== "string") {
      throw new TypeError("Expected a search result path");
    }
    return path;
  };
  return entries.map(entryPath);
}

test("search paths reject malformed responses without hiding excluded results", () => {
  expect(searchPaths({ entries: [{ path: "node_modules/pkg/readme.md" }] })).toEqual(["node_modules/pkg/readme.md"]);
  for (const invalid of [null, {}, { entries: [null] }, { entries: [{ path: 42 }] }]) {
    expect(() => searchPaths(invalid)).toThrow(TypeError);
  }
});

// @scenario specs/behaviours/workspace-access.feature: Requests outside the access token path are not found
test("requests outside the access token path are not found", async ({ request }) => {
  const server = await goaStart({ files: { "a.md": "# A" } });
  try {
    await inOrder(["/", "/api/info", "/v/not-the-token/api/info"], async (path) => {
      const response = await request.get(new URL(path, server.ready.url).href);
      expect(response.status(), path).toBe(HTTP_NOT_FOUND);
    });
  } finally {
    expect(await server.stop()).toBe(0);
  }
});

// @scenario specs/behaviours/workspace-access.feature: Every response carries the safety headers
// The foreign host row cannot be sent from a browser; the integration suite sends that header.
test("the viewer page and a request outside the token carry the safety headers", async ({ request }) => {
  const server = await goaStart({ files: { "a.md": "# A" } });
  try {
    const viewerResponse = await request.get(server.ready.url);
    expectSafetyHeaders(viewerResponse.headers());
    const outsideResponse = await request.get(new URL("/api/info", server.ready.url).href);
    expectSafetyHeaders(outsideResponse.headers());
  } finally {
    expect(await server.stop()).toBe(0);
  }
});

// @scenario specs/behaviours/workspace-access.feature: The viewer page allows scripts only from its own origin
test("the viewer page allows scripts only from its own origin", async ({ request }) => {
  const server = await goaStart({ files: { "a.md": "# A" } });
  try {
    const response = await request.get(server.ready.url);
    expect(directiveSources(response.headers()["content-security-policy"], "script-src")).toEqual(["'self'"]);
  } finally {
    expect(await server.stop()).toBe(0);
  }
});

// @scenario specs/behaviours/workspace-access.feature: Remote images may load from any host
test("the viewer page allows images from https and http sources", async ({ request }) => {
  const server = await goaStart({ files: { "a.md": "# A" } });
  try {
    const response = await request.get(server.ready.url);
    expect(directiveSources(response.headers()["content-security-policy"], "img-src")).toEqual(
      expect.arrayContaining(["https:", "http:"])
    );
  } finally {
    expect(await server.stop()).toBe(0);
  }
});

// @scenario specs/behaviours/workspace-access.feature: A raw HTML file is served as sandboxed plain text
test("a raw HTML file is served as sandboxed plain text", async ({ request }) => {
  const server = await goaStart({
    files: { "page.html": "<script>bad()</script>" },
  });
  try {
    const response = await request.get(goaAt(server.ready, "api/raw?path=page.html"));
    expect(response.headers()["content-type"]).toBe("text/plain; charset=utf-8");
    expect(response.headers()["content-security-policy"]).toMatch(/^sandbox/u);
    expect(await response.text()).toBe("<script>bad()</script>");
  } finally {
    expect(await server.stop()).toBe(0);
  }
});

// @scenario specs/behaviours/workspace-access.feature: Raw HTML in a Markdown document is shown as escaped text
test("raw HTML in a Markdown document shows as text and runs no script", async ({ page }) => {
  const server = await goaStart({
    files: { "doc.md": "# Doc\n\n<script>bad()</script>\n" },
    initial: "doc.md",
  });
  try {
    await page.goto(server.ready.url);
    await expect(page.locator(".document")).toContainText("<script>bad()</script>");
    expect(await page.locator(".document script").count()).toBe(0);
  } finally {
    expect(await server.stop()).toBe(0);
  }
});

// @scenario specs/behaviours/workspace-access.feature: A caller holding the viewer URL can read workspace files
test("a caller holding the viewer URL reads the details and content of notes.md", async ({ request }) => {
  const server = await goaStart({
    files: { "notes.md": "# Notes\n\nsecret words\n" },
  });
  try {
    const response = await request.get(goaAt(server.ready, "api/file?path=notes.md"));
    /** @type {unknown} */
    const details = await response.json();
    expect(details).toMatchObject({
      kind: "markdown",
      name: "notes.md",
      path: "notes.md",
    });
    assert.ok(typeof details === "object" && details !== null && "html" in details && typeof details.html === "string");
    expect(details.html).toContain("secret words");
  } finally {
    expect(await server.stop()).toBe(0);
  }
});

// @scenario specs/behaviours/workspace-access.feature: Folders are listed before files in case-insensitive name order
test("folders are listed before files in case-insensitive name order", async ({ page }) => {
  const server = await goaStart({
    dirs: ["docs", "Assets"],
    files: { "Alpha.md": "a", "beta.md": "b" },
  });
  try {
    await page.goto(server.ready.url);
    await expect(page.locator("#tree > div > button.entry")).toHaveText(["Assets", "docs", "Alpha.md", "beta.md"]);
  } finally {
    expect(await server.stop()).toBe(0);
  }
});

// @scenario specs/behaviours/workspace-access.feature: Excluded folder names are left out of the explorer listing
test.describe("excluded folder names are left out of the explorer listing", () => {
  for (const folder of excludedFolders) {
    test(`folder ${folder}`, async ({ page }) => {
      const server = await goaStart({
        files: { "visible.md": "v", [`${folder}/inside.md`]: "x" },
      });
      try {
        await page.goto(server.ready.url);
        await expect(page.locator("#tree"), folder).toContainText("visible.md");
        const names = await page.locator("#tree button.entry").allTextContents();
        expect(names, folder).not.toContain(folder);
      } finally {
        expect(await server.stop()).toBe(0);
      }
    });
  }
});

// @scenario specs/behaviours/workspace-access.feature: Excluded folder names are left out of search results
test.describe("excluded folder names are left out of search results", () => {
  for (const folder of excludedFolders) {
    test(`folder ${folder}`, async ({ request }) => {
      const server = await goaStart({ files: { [`${folder}/target.md`]: "x" } });
      try {
        const response = await request.get(goaAt(server.ready, "api/search?q=target"));
        /** @type {unknown} */
        const result = await response.json();
        const paths = searchPaths(result);
        expect(paths, folder).not.toContain(`${folder}/target.md`);
      } finally {
        expect(await server.stop()).toBe(0);
      }
    });
  }
});

// @scenario specs/behaviours/workspace-access.feature: Other hidden folders appear in the explorer listing
test("other hidden folders appear in the explorer listing", async ({ page }) => {
  const server = await goaStart({
    files: { ".notes/inside.md": "x", "visible.md": "v" },
  });
  try {
    await page.goto(server.ready.url);
    await expect(page.locator("#tree > div > button.entry")).toHaveText([".notes", "visible.md"]);
  } finally {
    expect(await server.stop()).toBe(0);
  }
});

// @scenario specs/behaviours/workspace-access.feature: A file in an excluded folder is still readable by its path
test("a file in an excluded folder is still readable by its path", async ({ request }) => {
  const server = await goaStart({
    files: { "node_modules/pkg/readme.md": "# Readme\n\npackage words\n" },
  });
  try {
    const path = encodeURIComponent("node_modules/pkg/readme.md");
    const response = await request.get(goaAt(server.ready, `api/file?path=${path}`));
    /** @type {unknown} */
    const details = await response.json();
    expect(details).toMatchObject({ kind: "markdown", name: "readme.md" });
    assert.ok(typeof details === "object" && details !== null && "html" in details && typeof details.html === "string");
    expect(details.html).toContain("package words");
  } finally {
    expect(await server.stop()).toBe(0);
  }
});

// @scenario specs/behaviours/workspace-access.feature: A path that leaves the workspace is refused
test("a path that leaves the workspace is refused", async ({ request }) => {
  const server = await goaStart({ files: { "notes.md": "# Notes" } });
  try {
    await inOrder(["../outside.md", "/etc/hosts", "notes.md%00"], async (value) => {
      const response = await request.get(goaAt(server.ready, `api/file?path=${value}`));
      expect(response.status(), value).toBe(HTTP_NOT_FOUND);
      expect(await response.text(), value).toContain("file is unavailable");
    });
  } finally {
    expect(await server.stop()).toBe(0);
  }
});

// @scenario specs/behaviours/workspace-access.feature: A symbolic link that points outside the workspace is refused
test("a symbolic link that points outside the workspace is refused", async ({ request }) => {
  const outside = await mkdtemp(nodePath.join(tmpdir(), "goa-outside-"));
  await writeFile(nodePath.join(outside, "secret.md"), "# Secret");
  const server = await goaStart({
    prepare: async (root) => {
      await symlink(nodePath.join(outside, "secret.md"), nodePath.join(root, "alias.md"));
      return [];
    },
  });
  try {
    const response = await request.get(goaAt(server.ready, "api/file?path=alias.md"));
    expect(response.status()).toBe(HTTP_NOT_FOUND);
    expect(await response.text()).toContain("file is unavailable");
  } finally {
    expect(await server.stop()).toBe(0);
    await rm(outside, { force: true, recursive: true });
  }
});

// @scenario specs/behaviours/workspace-access.feature: A special file in the workspace cannot be viewed
test("a named pipe or socket file in the workspace cannot be viewed", async ({ request }) => {
  /** @type {Record<string, (path: string) => Promise<() => Promise<void>>>} */
  const makers = {
    "named pipe": async (path) => {
      await execFileAsync("mkfifo", [path]);
      return () => Promise.resolve();
    },
    "socket file": async (path) => {
      const listener = createServer();
      listener.listen(path);
      await once(listener, "listening");
      return () =>
        new Promise((resolve, reject) => {
          listener.close((error) => {
            if (error) {
              reject(error);
            } else {
              resolve();
            }
          });
        });
    },
  };
  await inOrder(Object.entries(makers), async ([kind, make]) => {
    const server = await goaStart({
      prepare: async (root) => [await make(nodePath.join(root, "special-entry"))],
    });
    try {
      const response = await request.get(goaAt(server.ready, "api/file?path=special-entry"));
      expect(response.status(), kind).toBe(HTTP_NOT_FOUND);
      expect(await response.text(), kind).toContain("file is unavailable");
    } finally {
      expect(await server.stop()).toBe(0);
    }
  });
});

// @scenario specs/behaviours/workspace-access.feature: A file that cannot be shown inline is offered as a download
test("a file that cannot be shown inline is offered as a download", async ({ request }) => {
  const variants = ["a".repeat(PREVIEW_LIMIT_MIB * BYTES_PER_MIB + 1), "binary\0data", Buffer.from("6efffe", "hex")];
  const server = await goaStart({ files: { "sample.dat": "placeholder" } });
  try {
    await inOrder(variants, async (content) => {
      await writeFile(nodePath.join(server.root, "sample.dat"), content);
      const response = await request.get(goaAt(server.ready, "api/file?path=sample.dat"));
      /** @type {unknown} */
      const details = await response.json();
      assert.ok(typeof details === "object" && details !== null && "kind" in details);
      expect(details.kind).toBe("download");
      expect(details).not.toHaveProperty("html");
      expect(details).not.toHaveProperty("text");
    });
  } finally {
    expect(await server.stop()).toBe(0);
  }
});
