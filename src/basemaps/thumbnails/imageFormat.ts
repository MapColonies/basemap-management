/**
 * Minimal, dependency-free image-container sniffing for PNG and WebP.
 *
 * Only reads the magic bytes each format stores at the start of its header - it never decodes pixel
 * data, and it never looks at the dimension fields. That is enough to answer "is this actually a PNG
 * or a WebP container" without a native image-processing dependency, and without trusting a
 * client-supplied MIME type or file extension.
 */

type ImageMimeType = 'image/png' | 'image/webp';

// eslint-disable-next-line @typescript-eslint/no-magic-numbers -- the PNG file signature is a fixed, well-known byte sequence (not an arbitrary magic number)
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const RIFF_FOURCC_OFFSET = 0;
const WEBP_FOURCC_OFFSET = 8;
const WEBP_CHUNK_FOURCC_OFFSET = 12;
/** RIFF header (12 bytes) + the first chunk's FourCC (4 bytes). */
const WEBP_MIN_LENGTH = 16;
const FOURCC_LENGTH = 4;

/** The three VP8 bitstream chunks a well-formed WebP container can start with. */
const WEBP_CHUNK_FOURCCS = new Set(['VP8X', 'VP8L', 'VP8 ']);

function isPng(buffer: Buffer): boolean {
  return buffer.length >= PNG_SIGNATURE.length && buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE);
}

function isWebp(buffer: Buffer): boolean {
  if (buffer.length < WEBP_MIN_LENGTH) {
    return false;
  }
  if (buffer.toString('ascii', RIFF_FOURCC_OFFSET, RIFF_FOURCC_OFFSET + FOURCC_LENGTH) !== 'RIFF') {
    return false;
  }
  if (buffer.toString('ascii', WEBP_FOURCC_OFFSET, WEBP_FOURCC_OFFSET + FOURCC_LENGTH) !== 'WEBP') {
    return false;
  }
  return WEBP_CHUNK_FOURCCS.has(buffer.toString('ascii', WEBP_CHUNK_FOURCC_OFFSET, WEBP_CHUNK_FOURCC_OFFSET + FOURCC_LENGTH));
}

function sniffImageMimeType(buffer: Buffer): ImageMimeType | undefined {
  if (isPng(buffer)) {
    return 'image/png';
  }
  return isWebp(buffer) ? 'image/webp' : undefined;
}

export { sniffImageMimeType };
export type { ImageMimeType };
