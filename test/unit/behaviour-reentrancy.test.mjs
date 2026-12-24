import assert from "node:assert/strict";
import test from "node:test";
import { behaviourViewer, boot } from "#test/unit/behaviour-viewer-dom.mjs";

await test("viewer reports when tree removal is triggered by a disconnected child", async () => {
  const fixture = behaviourViewer({}, { url: "http://127.0.0.1:57300/v/token/" });
  try {
    const app = await boot(fixture.w);
    const tree = fixture.w.document.querySelector("#tree");
    assert.ok(tree);
    class TreeRemover extends fixture.w.HTMLElement {
      disconnectedCallback() {
        this.ownerDocument.querySelector("#tree")?.remove();
      }
    }
    fixture.w.customElements.define("tree-remover", TreeRemover);
    tree.append(fixture.w.document.createElement("tree-remover"));
    await assert.rejects(app.refresh(), /Viewer tree has no parent/u);
    app.dispose();
  } finally {
    fixture.close();
  }
});
