// Synthetic PNG encoder for the browser fixture: a solid RGB image of the requested size.
import { crc32, deflateSync } from "node:zlib";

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

/**
 * @param {string} type
 * @param {Buffer} payload
 * @returns {Buffer} The encoded PNG chunk.
 */
function pngChunk(type, payload) {
  const content = Buffer.concat([Buffer.from(type), payload]);
  const length = Buffer.alloc(PNG_WORD_BYTES);
  length.writeUInt32BE(payload.length);
  const crc = Buffer.alloc(PNG_WORD_BYTES);
  crc.writeUInt32BE(crc32(content));
  return Buffer.concat([length, content, crc]);
}

/**
 * @param {number} red
 * @param {number} green
 * @param {number} blue
 * @returns {Buffer} The encoded image.
 */
export function png(red, green, blue) {
  const width = 1600;
  const height = 800;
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
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(pixels)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}
