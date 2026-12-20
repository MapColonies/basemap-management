const DEFAULT_IMAGE_BYTE_LENGTH = 64;
const FILL_BYTE = 0xab;

function buildImageBuffer(byteLength = DEFAULT_IMAGE_BYTE_LENGTH): Buffer {
  return Buffer.alloc(byteLength, FILL_BYTE);
}

export { DEFAULT_IMAGE_BYTE_LENGTH, buildImageBuffer };
