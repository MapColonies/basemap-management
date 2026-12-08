// eslint-disable-next-line @typescript-eslint/no-magic-numbers -- fixed, well-known file signature bytes
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
// eslint-disable-next-line @typescript-eslint/no-magic-numbers -- the VP8L chunk's fixed 1-byte signature
const VP8L_SIGNATURE_BYTE = 0x2f;
// eslint-disable-next-line @typescript-eslint/no-magic-numbers -- the VP8 bitstream's fixed 3-byte start code
const VP8_START_CODE = [0x9d, 0x01, 0x2a];
const IHDR_DATA_LENGTH = 13;
const FOUR_BYTES = 4;
const THREE_BYTES = 3;
const TWO_BYTES = 2;
/** bit depth, colour type, compression, filter, interlace (5) + a placeholder CRC (4). */
const PNG_IHDR_TRAILER_LENGTH = 9;
const VP8L_WIDTH_BITS = 14;

const DEFAULT_IMAGE_DIMENSION = 128;

function fourByteUInt(value: number): Buffer {
  const buffer = Buffer.alloc(FOUR_BYTES);
  buffer.writeUInt32BE(value);
  return buffer;
}

function buildPngBuffer(width = DEFAULT_IMAGE_DIMENSION, height = DEFAULT_IMAGE_DIMENSION): Buffer {
  return Buffer.concat([
    Buffer.from(PNG_SIGNATURE),
    fourByteUInt(IHDR_DATA_LENGTH),
    Buffer.from('IHDR', 'ascii'),
    fourByteUInt(width),
    fourByteUInt(height),
    Buffer.alloc(PNG_IHDR_TRAILER_LENGTH),
  ]);
}

function riffHeader(): Buffer {
  return Buffer.concat([Buffer.from('RIFF', 'ascii'), Buffer.alloc(FOUR_BYTES), Buffer.from('WEBP', 'ascii')]);
}

/** Extended WebP: an explicit 24-bit canvas size, as animated/alpha files use. */
function buildWebpVp8xBuffer(width = DEFAULT_IMAGE_DIMENSION, height = DEFAULT_IMAGE_DIMENSION): Buffer {
  const widthMinusOne = Buffer.alloc(THREE_BYTES);
  widthMinusOne.writeUIntLE(width - 1, 0, THREE_BYTES);
  const heightMinusOne = Buffer.alloc(THREE_BYTES);
  heightMinusOne.writeUIntLE(height - 1, 0, THREE_BYTES);
  return Buffer.concat([
    riffHeader(),
    Buffer.from('VP8X', 'ascii'),
    Buffer.alloc(FOUR_BYTES),
    Buffer.from([0x00]),
    Buffer.alloc(THREE_BYTES),
    widthMinusOne,
    heightMinusOne,
  ]);
}

/** Lossless WebP: a 1-byte signature then a packed 14-bit width-1/height-1 pair. */
function buildWebpVp8lBuffer(width = DEFAULT_IMAGE_DIMENSION, height = DEFAULT_IMAGE_DIMENSION): Buffer {
  const packed = Buffer.alloc(FOUR_BYTES);
  packed.writeUInt32LE(((width - 1) | ((height - 1) << VP8L_WIDTH_BITS)) >>> 0);
  return Buffer.concat([riffHeader(), Buffer.from('VP8L', 'ascii'), Buffer.alloc(FOUR_BYTES), Buffer.from([VP8L_SIGNATURE_BYTE]), packed]);
}

/** Lossy WebP: a 3-byte frame tag, the start code, then 2-byte little-endian width/height. */
function buildWebpVp8Buffer(width = DEFAULT_IMAGE_DIMENSION, height = DEFAULT_IMAGE_DIMENSION): Buffer {
  const widthBuffer = Buffer.alloc(TWO_BYTES);
  widthBuffer.writeUInt16LE(width);
  const heightBuffer = Buffer.alloc(TWO_BYTES);
  heightBuffer.writeUInt16LE(height);
  return Buffer.concat([
    riffHeader(),
    Buffer.from('VP8 ', 'ascii'),
    Buffer.alloc(FOUR_BYTES),
    Buffer.alloc(THREE_BYTES),
    Buffer.from(VP8_START_CODE),
    widthBuffer,
    heightBuffer,
  ]);
}

export { DEFAULT_IMAGE_DIMENSION, buildPngBuffer, buildWebpVp8xBuffer, buildWebpVp8lBuffer, buildWebpVp8Buffer };
