import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import nodePath from "node:path";
import { createInterface } from "node:readline";
import { crc32, deflateSync } from "node:zlib";
import { parseRenderReadiness } from "./owned-viewer-process.mjs";

const PNG_WORD_BYTES = 4;
const PNG_HEADER_BYTES = 13;
const PNG_HEIGHT_OFFSET = 4;
const PNG_COLOR_CHANNELS = 3;
const PNG_BLUE_CHANNEL_OFFSET = 2;
const PNG_DEPTH_OFFSET = 8;
const PNG_DEPTH_BITS = 8;
const PNG_COLOR_TYPE_OFFSET = 9;
const PNG_RGB_COLOR_TYPE = 2;
const PNG_SIGNATURE_HEX = "89504e470d0a1a0a";

const INITIAL_IMAGE_RED = 35;
const INITIAL_IMAGE_GREEN = 112;
const INITIAL_IMAGE_BLUE = 187;
const EDITED_IMAGE_RED = 187;
const EDITED_IMAGE_GREEN = 55;
const EDITED_IMAGE_BLUE = 35;

const FIXTURE_DIRECTORY_COUNT = 85;
const FIXTURE_DIRECTORY_DIGITS = 3;
const FIXTURE_DIAGRAM_TABLE_COUNT = 10;
const FIXTURE_DIAGRAM_FIELD_COUNT = 8;
const FIXTURE_DEFAULT_ENTITY_FIELDS = 3;
const MAX_TCP_PORT = 65_535;
const VIEWER_READINESS_TIMEOUT_MS = 10_000;
const CONTROL_NOT_FOUND_STATUS = 404;
const CONTROL_ERROR_STATUS = 500;
const VIEWER_TERMINATE_TIMEOUT_MS = 5000;
const VIEWER_KILL_TIMEOUT_MS = 10_000;

const ARGUMENT_OFFSET = 2;
const BINARY_ARGUMENT_COUNT = 2;

const args = process.argv.slice(ARGUMENT_OFFSET);
if (
  args.length !== BINARY_ARGUMENT_COUNT ||
  args[0] !== "--binary" ||
  args[1] === undefined ||
  !nodePath.isAbsolute(args[1])
) {
  console.error("Usage: node test/browser/fixture.mjs --binary ABS");
  process.exitCode = 2;
} else {
  await run(args[1]);
}

/**
 * @param {number} red
 * @param {number} green
 * @param {number} blue
 * @returns {Buffer} The encoded image.
 */
function png(red, green, blue) {
  const width = 1600;
  const height = 800;
  /**
   * @param {string} type
   * @param {Buffer} payload
   * @returns {Buffer} The encoded PNG chunk.
   */
  function chunk(type, payload) {
    const content = Buffer.concat([Buffer.from(type), payload]);
    const length = Buffer.alloc(PNG_WORD_BYTES);
    length.writeUInt32BE(payload.length);
    const crc = Buffer.alloc(PNG_WORD_BYTES);
    crc.writeUInt32BE(crc32(content));
    return Buffer.concat([length, content, crc]);
  }
  const header = Buffer.alloc(PNG_HEADER_BYTES);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, PNG_HEIGHT_OFFSET);
  header[PNG_DEPTH_OFFSET] = PNG_DEPTH_BITS;
  header[PNG_COLOR_TYPE_OFFSET] = PNG_RGB_COLOR_TYPE;
  const pixels = Buffer.alloc((width * PNG_COLOR_CHANNELS + 1) * height);
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const offset = row * (width * PNG_COLOR_CHANNELS + 1) + column * PNG_COLOR_CHANNELS + 1;
      pixels[offset] = red;
      pixels[offset + 1] = green;
      pixels[offset + PNG_BLUE_CHANNEL_OFFSET] = blue;
    }
  }
  return Buffer.concat([
    Buffer.from(PNG_SIGNATURE_HEX, "hex"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * @param {Buffer} bytes
 * @returns {void}
 */
function writeViewerStderr(bytes) {
  process.stderr.write(bytes);
}

/**
 * @param {string} state
 * @returns {Promise<string[]>} Remaining registry entries, if the state directory still exists.
 */
async function remainingStateFiles(state) {
  try {
    return await readdir(state);
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") {
      return [];
    }
    throw error;
  }
}

/**
 * @param {string} binary
 * @returns {Promise<void>} When the owned fixture has exited.
 */
async function run(binary) {
  const parentClosed = new Promise((resolve) => {
    process.stdin.once("end", resolve);
  });
  process.stdin.resume();
  const scratch = await mkdtemp(nodePath.join(tmpdir(), "media-viewer-browser-"));
  const marker = nodePath.join(scratch, ".owned-media-viewer-browser");
  await writeFile(marker, "synthetic browser regression fixture\n");
  const root = nodePath.join(scratch, "workspace");
  const state = nodePath.join(scratch, "state");
  const nested = nodePath.join(root, "zz-selected", "nested");
  /** @type {import("node:child_process").ChildProcessWithoutNullStreams | undefined} */
  let child;
  /** @type {import("node:http").Server | undefined} */
  let control;
  let startupTimer;
  const runId = randomUUID();
  try {
    await mkdir(nested, { recursive: true });
    await mkdir(state);
    for (let index = 0; index < FIXTURE_DIRECTORY_COUNT; index++) {
      const folder = nodePath.join(root, `a${String(index).padStart(FIXTURE_DIRECTORY_DIGITS, "0")}-directory`);
      await mkdir(folder);
      await writeFile(nodePath.join(folder, "README.md"), "# Synthetic folder\n");
    }
    const diagram = ["erDiagram"];
    for (let index = 0; index < FIXTURE_DIAGRAM_TABLE_COUNT; index++) {
      diagram.push(
        `    TABLE_${index} {`,
        "        string synthetic_primary_id PK",
        "        string parent_reference FK"
      );
      for (let field = 0; field < FIXTURE_DIAGRAM_FIELD_COUNT; field++) {
        diagram.push(`        string descriptive_field_${field}`);
      }
      diagram.push("    }");
      if (index) {
        diagram.push(`    TABLE_0 ||--o{ TABLE_${index} : contains`);
      }
    }
    const markdown = [
      "# Selected current file\n\nSynthetic baseline prose remains readable.\n\n```mermaid",
      diagram.join("\n"),
      "```\n\n![Wide PNG](large.png)\n\n![Wide SVG](large.svg)\n\n[Second document](second.md) · [Invalid diagram](broken.md)\n",
      Array.from({ length: 25 }, (_, index) => `## Section ${index}\n\nSynthetic body paragraph.`).join("\n\n"),
      "",
    ].join("\n");
    const initial = nodePath.join(nested, "current.md");
    await writeFile(initial, markdown);
    await writeFile(nodePath.join(nested, "hello.py"), 'def answer():\n\treturn "test"\n');
    await writeFile(nodePath.join(nested, "hello-crlf.py"), 'def answer():\r\n\treturn "test"\r\n');
    await writeFile(nodePath.join(nested, "hello-no-final.py"), 'print("no final newline")');
    await writeFile(nodePath.join(nested, "hello.go"), 'package main\n\nfunc main() {\n\tprintln("hello")\n}\n');
    await writeFile(nodePath.join(nested, "unknown.odd"), "<script>plain text only</script>\n");
    await writeFile(nodePath.join(root, "a000-directory", "hidden.py"), 'print("found in a closed folder")\n');
    await writeFile(
      nodePath.join(nested, "large.png"),
      png(INITIAL_IMAGE_RED, INITIAL_IMAGE_GREEN, INITIAL_IMAGE_BLUE)
    );
    await writeFile(
      nodePath.join(nested, "large.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg" width="1800" height="900" viewBox="0 0 1800 900"><rect width="1800" height="900" fill="#668822"/><text x="40" y="150" font-size="90">Synthetic SVG corner</text><circle cx="1750" cy="850" r="35" fill="white"/></svg>'
    );
    await writeFile(
      nodePath.join(nested, "second.md"),
      "# Second document\n\n![Second image](large.svg)\n\n```mermaid\nflowchart LR\nA[Second] --> B[Complete]\n```\n"
    );
    await writeFile(
      nodePath.join(nested, "math.md"),
      '# Mathematical labels\n\n```mermaid\nflowchart LR\nA["$$x^2 + 1$$"] --> B["$$y$$"]\n```\n'
    );
    await writeFile(nodePath.join(nested, "broken.md"), "# Invalid diagram\n\n```mermaid\nnot a diagram !!!\n```\n");
    await writeFile(
      nodePath.join(nested, "links.md"),
      "# Link behavior\n\n[External guide](https://example.test/guide)\n\n<https://example.test/auto>\n\n[![Linked image](large.svg)](https://example.test/image)\n\n[Local document](second.md)\n\n[Email](mailto:reader@example.test)\n"
    );
    /**
     * @param {string} name
     * @param {number} [fields]
     * @returns {string} The synthetic ER entity.
     */
    const entity = (name, fields = FIXTURE_DEFAULT_ENTITY_FIELDS) =>
      `${name} {\n${Array.from({ length: fields }, (_, i) => ` string field_${i}`).join("\n")}\n}`;
    const erSamples = [
      `erDiagram\n${entity("DEFAULT_RECORD")}\nclassDef default fill:#0173B2,stroke:#000000,color:#FFFFFF`,
      `erDiagram\n${entity("NAMED_RECORD:::green", 1)}\nclassDef green fill:#28643C,color:#FFFFFF`,
      `erDiagram\n${entity("DIRECT_RECORD")}\nstyle DIRECT_RECORD fill:#604080,color:#FFFFFF`,
      `erDiagram\n${entity("PLAIN_RECORD")}`,
      `erDiagram\n${entity("BORDER_RECORD:::border")}\nclassDef border stroke:#a75400`,
    ];
    await writeFile(
      nodePath.join(nested, "er-styles.md"),
      `# ER style examples\n\n${erSamples.map((value) => `\`\`\`mermaid\n${value}\n\`\`\``).join("\n\n")}`
    );
    await writeFile(
      nodePath.join(nested, "mermaid-labels.md"),
      '# Mermaid label typography\n\n```mermaid\nflowchart LR\nA["Default first line<br/>Default second line"] -->|Default edge| B["Explicit style"] --> C["ClassDef style"]\nstyle B color:#ffdd00,font-weight:400\nclassDef authored fill:#364152,color:#77ff99,font-weight:400\nclass C authored\n```\n\n```mermaid\njourney\n  title Default title\n  section Work\n    Start: 5: User\n```\n'
    );
    await writeFile(
      nodePath.join(nested, "copy.md"),
      '# Code examples\n\nInline `unaffected` code.\n\n```http\nGET /notes?x=1&y=2\n\t{"label":"<safe>"}\n```\n'
    );
    child = spawn(
      binary,
      [
        "serve",
        "--root",
        root,
        "--owner-pid",
        String(process.pid),
        "--state-dir",
        state,
        "--initial-file",
        await realpath(initial),
      ],
      { stdio: ["pipe", "pipe", "pipe"] }
    );
    child.stderr.on("data", writeViewerStderr);
    const lines = createInterface({ input: child.stdout });
    /** @type {ReturnType<typeof parseRenderReadiness> & {port: number}} */
    let startup;
    /** @returns {Promise<never>} The fixture readiness deadline. */
    const waitForStartupDeadline = () =>
      new Promise((resolve, reject) => {
        startupTimer = setTimeout(
          () => reject(new Error("Viewer readiness exceeded 10 seconds")),
          VIEWER_READINESS_TIMEOUT_MS
        );
      });
    try {
      startup = await Promise.race([
        once(lines, "line").then(([line]) => {
          if (typeof line !== "string") {
            throw new Error("Invalid viewer readiness line");
          }
          const record = parseRenderReadiness(line);
          /** @type {unknown} */
          const port = Reflect.get(record, "port");
          if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > MAX_TCP_PORT) {
            throw new Error("Invalid viewer readiness port");
          }
          return { ...record, port };
        }),
        once(child, "error").then(([error]) => {
          throw error;
        }),
        once(child, "exit").then(() => {
          throw new Error("Viewer exited before readiness");
        }),
        waitForStartupDeadline(),
      ]);
    } finally {
      clearTimeout(startupTimer);
    }
    const ready = startup;
    control = createServer(async (request, response) => {
      try {
        if (request.method === "GET" && request.url === "/info") {
          response.setHeader("Content-Type", "application/json");
          response.end(
            JSON.stringify({
              type: "owned-media-viewer-browser-fixture",
              version: 1,
              runId,
              viewerUrl: ready.url,
              initialFile: "zz-selected/nested/current.md",
            })
          );
        } else if (request.method === "GET" && request.url === "/") {
          response.setHeader("Content-Type", "text/html");
          response.end(
            "<!doctype html><title>Synthetic media viewer fixture</title><p>Owned browser regression fixture.</p>"
          );
        } else if (request.method === "POST" && request.url === "/edit-code") {
          await writeFile(
            nodePath.join(nested, "copy.md"),
            '# Code examples\n\nInline `unaffected` code.\n\n```json\n{\n\t"saved": "external update"\n}\n```\n'
          );
          response.end("updated");
        } else if (request.method === "POST" && request.url === "/edit-image") {
          await writeFile(
            nodePath.join(nested, "large.png"),
            png(EDITED_IMAGE_RED, EDITED_IMAGE_GREEN, EDITED_IMAGE_BLUE)
          );
          response.end("updated");
        } else if (request.method === "POST" && request.url === "/edit-diagram") {
          await writeFile(
            initial,
            markdown
              .replace("descriptive_field_0", "externally_updated_field")
              .replace("Synthetic baseline prose", "Externally updated prose")
          );
          response.end("updated");
        } else if (request.method === "POST" && request.url === "/edit-mermaid-labels") {
          const path = nodePath.join(nested, "mermaid-labels.md");
          const source = await readFile(path, "utf8");
          await writeFile(path, source.replace("Explicit style", "Externally updated style"));
          response.end("updated");
        } else if (request.method === "POST" && request.url === "/edit-prose") {
          await writeFile(initial, `${await readFile(initial, "utf8")}\nExternal sidebar-refresh marker.\n`);
          response.end("updated");
        } else {
          response.writeHead(CONTROL_NOT_FOUND_STATUS);
          response.end("Unknown fixture operation");
        }
      } catch (error) {
        response.writeHead(CONTROL_ERROR_STATUS);
        response.end(error instanceof Error ? error.message : String(error));
      }
    });
    control.listen(0, "127.0.0.1");
    await once(control, "listening");
    const address = control.address();
    if (!address || typeof address === "string") {
      throw new Error("Expected the control server TCP address");
    }
    console.log(
      JSON.stringify({
        fixtureUrl: `http://127.0.0.1:${address.port}/`,
        viewerPort: ready.port,
        ownerPid: process.pid,
      })
    );
    const runningChild = child;
    await Promise.race([
      parentClosed,
      new Promise((resolve) => {
        process.once("SIGINT", resolve);
        process.once("SIGTERM", resolve);
        runningChild.once("exit", resolve);
      }),
    ]);
  } finally {
    let forcedShutdown = false;
    if (control) {
      const server = control;
      const closed = new Promise((resolve) => {
        server.close(resolve);
      });
      server.closeAllConnections();
      await closed;
    }
    if (child && child.exitCode === null && child.signalCode === null) {
      const viewer = child;
      const exited = once(viewer, "exit");
      viewer.stdin.end();
      const terminate = setTimeout(() => {
        forcedShutdown = true;
        viewer.kill("SIGTERM");
      }, VIEWER_TERMINATE_TIMEOUT_MS);
      const kill = setTimeout(() => {
        forcedShutdown = true;
        viewer.kill("SIGKILL");
      }, VIEWER_KILL_TIMEOUT_MS);
      try {
        await exited;
      } finally {
        clearTimeout(terminate);
        clearTimeout(kill);
      }
    }
    const remaining = await remainingStateFiles(state);
    if ((await readFile(marker, "utf8")) !== "synthetic browser regression fixture\n") {
      throw new Error("Cleanup ownership marker changed");
    }
    await rm(scratch, { recursive: true });
    console.log(
      JSON.stringify({
        cleanup: "complete",
        viewerExit: child?.exitCode ?? null,
      })
    );
    if (forcedShutdown || remaining.some((name) => name.endsWith(".json"))) {
      throw new Error("Viewer teardown required escalation or left registry records");
    }
  }
}
