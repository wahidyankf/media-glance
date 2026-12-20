// Owned viewer fixtures for the browser behaviour bindings. Each run starts the real built binary over a fresh
// synthetic workspace, and stops it and removes the workspace when the run ends.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

/** @import { Page } from "@playwright/test" */

const repository = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const binary = join(repository, "build", "media-glance");

// The first stdout line of the viewer is its readiness record, which carries the viewer address.
/**
 * @param {string} root
 * @param {string} state
 * @param {string} initialFile
 * @returns The started viewer and readiness record.
 */
async function startViewer(root, state, initialFile) {
  const child = spawn(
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
      join(root, initialFile),
    ],
    { stdio: ["pipe", "pipe", "pipe"] }
  );
  child.stderr.on("data", (bytes) => process.stderr.write(bytes));
  const lines = createInterface({ input: child.stdout });
  const [line] = await Promise.race([
    once(lines, "line"),
    once(child, "exit").then(() => {
      throw new Error("viewer exited before readiness");
    }),
  ]);
  return { child, lines, ready: JSON.parse(line) };
}

/**
 * @param {string} root
 * @param {string} name
 * @param {string | Uint8Array} content
 */
async function writeWorkspaceFile(root, name, content) {
  const target = join(root, name);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content);
}

// Runs the journey against a viewer over the given files, then stops the viewer and removes its workspace.
export async function withBehaviourViewer({ files, initial }, journey) {
  const scratch = await mkdtemp(join(tmpdir(), "media-glance-behaviour-"));
  const root = join(scratch, "workspace");
  const state = join(scratch, "state");
  await mkdir(root, { recursive: true });
  await mkdir(state, { recursive: true });
  const names = Object.keys(files);
  for (let start = 0; start < names.length; start += 500)
    await Promise.all(names.slice(start, start + 500).map((name) => writeWorkspaceFile(root, name, files[name])));
  const { child, lines, ready } = await startViewer(root, state, initial);
  const viewer = {
    url: ready.url,
    root,
    async write(name, content) {
      await writeWorkspaceFile(root, name, content);
    },
    async remove(name) {
      await rm(join(root, name), { force: true });
    },
  };
  try {
    return await journey(viewer);
  } finally {
    lines.close();
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGTERM");
      await once(child, "exit");
    }
    await rm(scratch, { recursive: true, force: true });
  }
}

// Opens a file in the viewer as the browser would, and waits until its title shows the file.
export async function openBehaviourFile(page, viewer, file) {
  const address = new URL(viewer.url);
  address.searchParams.set("file", file);
  await page.goto(address.href);
  await page.locator(".file-title", { hasText: file }).waitFor();
}

/**
 * @param {Page} page
 * @param {string} selector
 * @returns {Promise<boolean>} Whether the dialog is open.
 */
export function dialogIsOpen(page, selector) {
  return page.evaluate((query) => document.querySelector(query)?.open === true, selector);
}

// A PNG of the given size and colour, built from raw rows so the viewer decodes a real image.
/**
 * @param {number} width
 * @param {number} height
 * @param {[number, number, number]} color
 * @returns {Buffer} The encoded PNG image.
 */
export function pngBytes(width, height, [red, green, blue]) {
  /**
   * @param {Uint8Array} bytes
   * @returns {number} The PNG chunk checksum.
   */
  function checksum(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }
  /**
   * @param {string} type
   * @param {Uint8Array} payload
   * @returns {Buffer} The encoded PNG chunk.
   */
  function chunk(type, payload) {
    const content = Buffer.concat([Buffer.from(type), payload]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(payload.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(checksum(content));
    return Buffer.concat([length, content, crc]);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const pixels = Buffer.alloc((width * 3 + 1) * height);
  for (let row = 0; row < height; row++)
    for (let column = 0; column < width; column++) {
      const offset = row * (width * 3 + 1) + column * 3 + 1;
      pixels[offset] = red;
      pixels[offset + 1] = green;
      pixels[offset + 2] = blue;
    }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export const pdfBytes = Buffer.from("%PDF-1.4\n%synthetic viewer fixture\n%%EOF\n");
export const binaryBytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff, 0x00, 0x01]);
