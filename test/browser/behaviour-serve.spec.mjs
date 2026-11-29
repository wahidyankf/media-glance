import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { goaAt, goaStart } from "./behaviour-serve-support.mjs";

// @scenario specs/behaviours/command-line.feature: Serve opens the initial file when it is a regular file in the root
test("the browser opens the initial file that the ready record selects", async ({
  page,
}) => {
  const server = await goaStart({
    files: { "notes/today.md": "# Today\n\nfocused notes\n" },
    initial: "notes/today.md",
  });
  try {
    expect(new URL(server.ready.url).searchParams.get("file")).toBe(
      "notes/today.md",
    );
    await page.goto(server.ready.url);
    await expect(page.locator(".document")).toContainText("focused notes");
  } finally {
    expect(await server.stop()).toBe(0);
  }
});

// @scenario specs/behaviours/command-line.feature: Serve selects README.md when the initial file is not usable
test("the browser opens README.md when the initial file is not usable", async ({
  page,
}) => {
  const outside = await mkdtemp(join(tmpdir(), "goa-outside-"));
  await writeFile(join(outside, "notes.md"), "# Outside\n");
  const rows = [
    { condition: "no initial file", initial: "", dirs: [] },
    {
      condition: "a regular file outside the workspace",
      initial: join(outside, "notes.md"),
      dirs: [],
    },
    {
      condition: "a directory inside the workspace",
      initial: "docs",
      dirs: ["docs"],
    },
  ];
  try {
    for (const row of rows) {
      const server = await goaStart({
        files: { "README.md": "# Readme\n\nreadme words\n" },
        dirs: row.dirs,
        initial: row.initial,
      });
      try {
        expect(
          new URL(server.ready.url).searchParams.get("file"),
          row.condition,
        ).toBe("README.md");
        await page.goto(server.ready.url);
        await expect(page.locator(".document"), row.condition).toContainText(
          "readme words",
        );
      } finally {
        expect(await server.stop()).toBe(0);
      }
    }
  } finally {
    await rm(outside, { recursive: true, force: true });
  }
});

// @scenario specs/behaviours/server-lifecycle.feature: Each start gets a new instance identity and access token
test("two starts on one workspace get different identities and 64-character tokens", async ({
  page,
}) => {
  const first = await goaStart({ files: { "a.md": "# A" } });
  const second = await goaStart({ root: first.root });
  try {
    expect(second.ready.instance).not.toBe(first.ready.instance);
    for (const server of [first, second]) {
      const token = new URL(server.ready.url).pathname.split("/")[2];
      expect(token).toHaveLength(64);
      const response = await page.goto(server.ready.url);
      expect(response?.status()).toBe(200);
    }
  } finally {
    expect(await second.stop()).toBe(0);
    expect(await first.stop()).toBe(0);
  }
});

// @scenario specs/behaviours/server-lifecycle.feature: Closing the browser tab leaves the server running
test("closing the browser tab leaves the server answering", async ({
  browser,
  request,
}) => {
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
    expect((await request.get(goaAt(server.ready, "api/info"))).status()).toBe(
      200,
    );
  } finally {
    expect(await server.stop()).toBe(0);
  }
});
