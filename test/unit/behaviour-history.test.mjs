import assert from "node:assert/strict";
import test from "node:test";
import {
  behaviourViewer,
  boot,
  markdownFile,
  openedFile,
  pressKey,
  standaloneFile,
} from "./behaviour-viewer-dom.mjs";

function behaviourHistoryViewer(initial, files = {}) {
  const pages = Object.fromEntries(
    ["a.md", "b.md", "c.md"].map((path) => [path, markdownFile(path)]),
  );
  return behaviourViewer(
    { ...pages, ...files },
    { url: `http://127.0.0.1:57300/v/token/?file=${initial}` },
  );
}

// @scenario specs/behaviours/file-history.feature: Reloading the page starts a new history
test("Reloading the page starts a new history that Ctrl+O and Ctrl+I cannot walk", async () => {
  const before = behaviourHistoryViewer("a.md");
  const first = await boot(before.w);
  await first.navigate("b.md");
  await first.navigate("c.md");
  await pressKey(before, { key: "o", ctrlKey: true });
  assert.equal(openedFile(before), "b.md");
  first.dispose();
  before.close();

  const after = behaviourHistoryViewer("b.md", before.files);
  const reloaded = await boot(after.w);
  await pressKey(after, { key: "o", ctrlKey: true });
  assert.equal(openedFile(after), "b.md");
  await pressKey(after, { key: "i", ctrlKey: true });
  assert.equal(openedFile(after), "b.md");
  assert.equal(after.w.location.search, "?file=b.md");
  reloaded.dispose();
  after.close();
});

// @scenario specs/behaviours/file-history.feature: A focused PDF pane takes Ctrl+O and Ctrl+I
test("Keys pressed while the PDF pane has focus do not move the viewer history", async () => {
  const f = behaviourViewer(
    {
      "one.md": markdownFile("one.md"),
      "report.pdf": standaloneFile("report.pdf", "pdf"),
    },
    { url: "http://127.0.0.1:57300/v/token/?file=one.md" },
  );
  const app = await boot(f.w);
  await app.navigate("report.pdf");
  const frame = f.w.document.querySelector("iframe");
  frame.focus();
  assert.equal(f.w.document.activeElement, frame);
  frame.contentDocument.dispatchEvent(
    new f.w.KeyboardEvent("keydown", {
      key: "o",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    }),
  );
  await pressKey(f, { key: "i", ctrlKey: true }, frame.contentDocument);
  assert.equal(openedFile(f), "report.pdf");
  assert.equal(f.w.location.search, "?file=report.pdf");
  await pressKey(f, { key: "o", ctrlKey: true });
  assert.equal(
    openedFile(f),
    "one.md",
    "the same keys act once the viewer has focus",
  );
  app.dispose();
  f.close();
});
