import { spawn } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";

// One pixel of real PNG bytes, so workspace and remote images load as images.
export const behaviourRenderPixel = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

const FENCE = "```";
const behaviourRenderKiB = (bytes, fill) => fill.repeat(bytes);
const behaviourRenderHead = "package main\n//";
const behaviourRenderExact =
  behaviourRenderHead +
  behaviourRenderKiB(128 * 1024 - behaviourRenderHead.length - 1, "x") +
  "\n";

export const behaviourRenderFiles = {
  "notes.md":
    "# Notes heading\n\nBody with **bold** text.\n\n| Name | Value |\n|---|---|\n| one | 1 |\n\n- [x] shipped\n\n~~struck text~~\n\n## Plan Anchor\n",
  "guide.markdown": "# Guide heading\n\nGuide body.\n",
  "plan.md": "# Plan heading\n\nPlan body.\n",
  "notes/todo.md": "# Todo heading\n\nTodo body.\n",
  "docs/guide.md":
    "[Up](../plan.md)\n\n[Root](/notes/todo.md)\n\n![Logo](../img/logo.png)\n",
  "img/logo.png": behaviourRenderPixel,
  "links.md":
    "[Plan](plan.md)\n\n[Bad](javascript:alert(1))\n\n[Mail](mailto:team@example.org)\n\n[Read over HTTP](http://docs.example.org/page)\n\n[Read over HTTPS](https://docs.example.org/page)\n\n![Remote](https://images.example.org/chart.png)\n",
  "main.go": 'package main\r\n\r\nfunc main() {\r\n\tprintln("hello")\r\n}\r\n',
  "exact.go": behaviourRenderExact,
  "over.go": behaviourRenderExact + "x",
  "binary.go": Buffer.from([0x70, 0x6b, 0x67, 0x20, 0xff, 0xfe, 0x0a]),
  "fences.md":
    "```go\nfunc main() {}\n```\n\n```no-such-language\n<safe>\n```\n",
  "budget.md":
    FENCE +
    "go\n" +
    behaviourRenderKiB(120 * 1024, "a") +
    "\n" +
    FENCE +
    "\n\n" +
    FENCE +
    "go\n" +
    behaviourRenderKiB(16 * 1024, "b") +
    "\n" +
    FENCE +
    "\n",
  "copy.md": '```http\nGET /notes?x=1&y=2\n\t{"label":"<safe>"}\n```\n',
  "notes.txt": "plain notes\n\tindented line\n",
  "inline.md":
    "Inline `code` here.\n\n```mermaid\nflowchart LR\n  A --> B\n```\n",
  "diagram.md": "```mermaid\nflowchart LR\n  A[Start] --> B[End]\n```\n",
  "diagrams2.md":
    "```mermaid\nflowchart LR\n  A[First] --> B\n```\n\n" +
    "```mermaid\nflowchart LR\n  C[Second] --> D\n```\n",
  "no-diagram.md": "# Plain page\n\nNo diagram here.\n",
  "strict.md":
    "```mermaid\nflowchart LR\n  A[\"<img src=x onerror='globalThis.mgRenderPwned = true'>\"] --> B\n```\n",
  "broken.md": "```mermaid\nnot a diagram !!!\n```\n",
  "math.md": '```mermaid\nflowchart LR\n  A["$$x^2 + 1$$"] --> B\n```\n',
  "dollar.md": "Formula $x^2$ here.\n",
};

// Starts the built viewer on a workspace written under test-results, and returns its readiness URL.
export async function behaviourRenderStart(files = behaviourRenderFiles) {
  await mkdir(resolve("test-results"), { recursive: true });
  const scratch = await mkdtemp(
    join(resolve("test-results"), "behaviour-render-"),
  );
  const root = join(scratch, "workspace");
  const state = join(scratch, "state");
  await mkdir(root, { recursive: true });
  await mkdir(state, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    const path = join(root, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  }
  const initial = await realpath(join(root, "no-diagram.md"));
  const child = spawn(
    resolve("build/media-glance"),
    [
      "serve",
      "--root",
      await realpath(root),
      "--owner-pid",
      String(process.pid),
      "--state-dir",
      state,
      "--initial-file",
      initial,
    ],
    { stdio: ["pipe", "pipe", "pipe"] },
  );
  const lines = createInterface({ input: child.stdout });
  const ready = await new Promise((resolveReady, reject) => {
    child.once("exit", () =>
      reject(new Error("viewer exited before readiness")),
    );
    lines.once("line", (line) => resolveReady(JSON.parse(line)));
  });
  return {
    url: ready.url,
    address(file) {
      const address = new URL(ready.url);
      address.searchParams.set("file", file);
      return address.href;
    },
    async stop() {
      lines.close();
      if (child.exitCode === null && child.signalCode === null) {
        const exited = new Promise((done) => child.once("exit", done));
        child.kill("SIGTERM");
        await exited;
      }
      await rm(scratch, { recursive: true, force: true });
    },
  };
}
