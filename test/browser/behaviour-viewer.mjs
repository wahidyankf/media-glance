// Owned viewer fixtures for the browser behaviour bindings. Each run starts the real built binary over a fresh
// synthetic workspace, and stops it and removes the workspace when the run ends.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import nodePath from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { createOwnedViewerProcess } from "./owned-viewer-process.mjs";

/** @import { Page } from "@playwright/test" */

const repository = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), "..", "..");
const binary = nodePath.join(repository, "build", "media-glance");

const WORKSPACE_WRITE_BATCH_SIZE = 500;

/**
 * @param {string} root
 * @param {string} name
 * @param {string | Uint8Array} content
 */
async function writeWorkspaceFile(root, name, content) {
  const target = nodePath.join(root, name);
  await mkdir(nodePath.dirname(target), { recursive: true });
  await writeFile(target, content);
}

/**
 * @typedef {{url: string, root: string, write: (name: string, content: string | Uint8Array) => Promise<void>,
 *   remove: (name: string) => Promise<void>}} BehaviourViewer
 */
/**
 * @template T - Journey result.
 * @param {{files: Record<string, string | Uint8Array>, initial: string}} fixture
 * @param {(viewer: BehaviourViewer) => Promise<T>} journey
 * @param {{binary?: string, scratchBase?: string, startupTimeoutMs?: number, onSpawn?: (child: import("node:child_process").ChildProcessWithoutNullStreams) => void}} [options]
 * @returns {Promise<T>} The journey result.
 */
export async function withBehaviourViewer({ files, initial }, journey, options = {}) {
  const scratchBase = options.scratchBase ?? tmpdir();
  await mkdir(scratchBase, { recursive: true });
  const scratch = await mkdtemp(nodePath.join(scratchBase, "media-glance-behaviour-"));
  const root = nodePath.join(scratch, "workspace");
  const state = nodePath.join(scratch, "state");
  /** @type {ReturnType<typeof createOwnedViewerProcess> | undefined} */
  let owned;
  const cleanup = async () => {
    /** @type {unknown[]} */
    const failures = [];
    try {
      await owned?.stop();
    } catch (error) {
      failures.push(error);
    }
    const child = owned?.child;
    if (!child || typeof child.pid !== "number" || child.exitCode !== null || child.signalCode !== null) {
      try {
        await rm(scratch, { force: true, recursive: true });
      } catch (error) {
        failures.push(error);
      }
    } else {
      failures.push(new Error(`Viewer may still run; retained workspace: ${scratch}`));
    }
    if (failures.length > 0) {
      throw new AggregateError(failures, "Could not completely clean the viewer fixture");
    }
  };
  /** @type {T} */
  let result;
  try {
    await mkdir(root, { recursive: true });
    await mkdir(state, { recursive: true });
    const names = Object.keys(files);
    for (let start = 0; start < names.length; start += WORKSPACE_WRITE_BATCH_SIZE) {
      const writes = await Promise.allSettled(
        names.slice(start, start + WORKSPACE_WRITE_BATCH_SIZE).map(async (name) => {
          const content = files[name];
          if (content === undefined) {
            throw new Error(`Missing fixture file: ${name}`);
          }
          return writeWorkspaceFile(root, name, content);
        })
      );
      const failed = writes.find((write) => write.status === "rejected");
      if (failed?.status === "rejected") {
        /** @type {unknown} */
        const error = failed.reason;
        throw error instanceof Error ? error : new Error(String(error));
      }
    }
    const executable = options.binary ?? binary;
    owned = createOwnedViewerProcess({
      args: [
        "serve",
        "--root",
        root,
        "--owner-pid",
        String(process.pid),
        "--state-dir",
        state,
        "--initial-file",
        nodePath.join(root, initial),
      ],
      binary: executable,
      forwardStderr: true,
      startupTimeoutMs: options.startupTimeoutMs,
    });
    options.onSpawn?.(owned.child);
    const ready = await owned.ready();
    /** @type {BehaviourViewer} */
    const viewer = {
      url: ready.url,
      root,
      async write(name, content) {
        await writeWorkspaceFile(root, name, content);
      },
      async remove(name) {
        await rm(nodePath.join(root, name), { force: true });
      },
    };
    result = await journey(viewer);
  } catch (error) {
    try {
      await cleanup();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "Viewer fixture setup and cleanup failed", {
        cause: cleanupError,
      });
    }
    if (owned?.childError && owned.childError !== error) {
      throw new AggregateError([error, owned.childError], "Viewer fixture setup failed", { cause: error });
    }
    throw error;
  }
  await cleanup();
  return result;
}

// Opens a file in the viewer as the browser would, and waits until its title shows the file.
/**
 * @param {Page} page
 * @param {Pick<BehaviourViewer, "url">} viewer
 * @param {string} file
 */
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
  return page.evaluate((query) => {
    const dialog = document.querySelector(query);
    return dialog instanceof HTMLDialogElement && dialog.open;
  }, selector);
}

const CRC_BITS_PER_BYTE = 8;
const CRC_POLYNOMIAL = 0xedb8_8320;
const CRC_MASK = 0xffff_ffff;
const PNG_WORD_BYTES = 4;
const PNG_HEADER_BYTES = 13;
const PNG_HEIGHT_OFFSET = 4;
const PNG_DEPTH_OFFSET = 8;
const PNG_DEPTH_BITS = 8;
const PNG_COLOR_TYPE_OFFSET = 9;
const PNG_RGB_COLOR_TYPE = 2;
const PNG_COLOR_CHANNELS = 3;
const PNG_BLUE_CHANNEL_OFFSET = 2;
const PNG_SIGNATURE = Buffer.from("89504e470d0a1a0a", "hex");
// A synthetic ZIP signature followed by bytes that make the fixture binary.
const BINARY_FIXTURE_BYTES = Buffer.from("504b030400ff0001", "hex");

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
    let crc = CRC_MASK;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < CRC_BITS_PER_BYTE; bit++) {
        crc = (crc >>> 1) ^ (crc & 1 ? CRC_POLYNOMIAL : 0);
      }
    }
    return (crc ^ CRC_MASK) >>> 0;
  }
  /**
   * @param {string} type
   * @param {Uint8Array} payload
   * @returns {Buffer} The encoded PNG chunk.
   */
  function chunk(type, payload) {
    const content = Buffer.concat([Buffer.from(type), payload]);
    const length = Buffer.alloc(PNG_WORD_BYTES);
    length.writeUInt32BE(payload.length);
    const crc = Buffer.alloc(PNG_WORD_BYTES);
    crc.writeUInt32BE(checksum(content));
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
    Buffer.from(PNG_SIGNATURE),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export const pdfBytes = Buffer.from("%PDF-1.4\n%synthetic viewer fixture\n%%EOF\n");
export const binaryBytes = Buffer.from(BINARY_FIXTURE_BYTES);
