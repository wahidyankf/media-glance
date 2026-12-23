import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import nodePath from "node:path";
import { expect, test } from "@playwright/test";
import { goaAt, goaStart } from "./behaviour-serve-support.mjs";
import { inOrder } from "./in-order.mjs";

// The path of a serve URL is /<kind>/<token>, so the token is the third segment.
const TOKEN_PATH_INDEX = 2;

const VIEWER_TOKEN_HEX_LENGTH = 64;
const HTTP_OK = 200;

// @scenario specs/behaviours/command-line.feature: Serve opens the initial file when it is a regular file in the root
test("the browser opens the initial file that the ready record selects", async ({ page }) => {
  const server = await goaStart({
    files: { "notes/today.md": "# Today\n\nfocused notes\n" },
    initial: "notes/today.md",
  });
  try {
    expect(new URL(server.ready.url).searchParams.get("file")).toBe("notes/today.md");
    await page.goto(server.ready.url);
    await expect(page.locator(".document")).toContainText("focused notes");
  } finally {
    expect(await server.stop()).toBe(0);
  }
});

// @scenario specs/behaviours/command-line.feature: Serve selects README.md when the initial file is not usable
test("the browser opens README.md when the initial file is not usable", async ({ page }) => {
  const outside = await mkdtemp(nodePath.join(tmpdir(), "goa-outside-"));
  await writeFile(nodePath.join(outside, "notes.md"), "# Outside\n");
  const rows = [
    { condition: "no initial file", dirs: [], initial: "" },
    {
      condition: "a regular file outside the workspace",
      dirs: [],
      initial: nodePath.join(outside, "notes.md"),
    },
    {
      condition: "a directory inside the workspace",
      dirs: ["docs"],
      initial: "docs",
    },
  ];
  try {
    await inOrder(rows, async (row) => {
      const server = await goaStart({
        dirs: row.dirs,
        files: { "README.md": "# Readme\n\nreadme words\n" },
        initial: row.initial,
      });
      try {
        expect(new URL(server.ready.url).searchParams.get("file"), row.condition).toBe("README.md");
        await page.goto(server.ready.url);
        await expect(page.locator(".document"), row.condition).toContainText("readme words");
      } finally {
        expect(await server.stop()).toBe(0);
      }
    });
  } finally {
    await rm(outside, { force: true, recursive: true });
  }
});

// @scenario specs/behaviours/server-lifecycle.feature: Each start gets a new instance identity and access token
test("two starts on one workspace get different identities and 64-character tokens", async ({ page }) => {
  const first = await goaStart({ files: { "a.md": "# A" } });
  const second = await goaStart({ root: first.root });
  try {
    expect(second.ready.instance).not.toBe(first.ready.instance);
    await inOrder([first, second], async (server) => {
      const token = new URL(server.ready.url).pathname.split("/").at(TOKEN_PATH_INDEX);
      expect(token).toHaveLength(VIEWER_TOKEN_HEX_LENGTH);
      const response = await page.goto(server.ready.url);
      expect(response?.status()).toBe(HTTP_OK);
    });
  } finally {
    expect(await second.stop()).toBe(0);
    expect(await first.stop()).toBe(0);
  }
});

// @scenario specs/behaviours/server-lifecycle.feature: Closing the browser tab leaves the server running
test("closing the browser tab leaves the server answering", async ({ browser, request }) => {
  const server = await goaStart({
    files: { "notes.md": "# Notes" },
    initial: "notes.md",
  });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(server.ready.url);
    await expect(page.locator(".document")).toContainText("Notes");
    await context.close();
    const infoResponse = await request.get(goaAt(server.ready, "api/info"));
    expect(infoResponse.status()).toBe(HTTP_OK);
  } finally {
    expect(await server.stop()).toBe(0);
  }
});
