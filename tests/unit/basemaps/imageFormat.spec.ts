import { describe, it, expect } from 'vitest';
import { sniffImageMimeType } from '@src/basemaps/thumbnails/imageFormat';
import { buildPngBuffer, buildWebpVp8Buffer, buildWebpVp8lBuffer, buildWebpVp8xBuffer } from '@tests/helpers/imageBuffers';

describe('sniffImageMimeType', () => {
  it('recognizes a valid PNG', () => {
    expect(sniffImageMimeType(buildPngBuffer())).toBe('image/png');
  });

  it('recognizes a valid WebP (VP8X extended)', () => {
    expect(sniffImageMimeType(buildWebpVp8xBuffer())).toBe('image/webp');
  });

  it('recognizes a valid WebP (VP8L lossless)', () => {
    expect(sniffImageMimeType(buildWebpVp8lBuffer())).toBe('image/webp');
  });

  it('recognizes a valid WebP (VP8 lossy)', () => {
    expect(sniffImageMimeType(buildWebpVp8Buffer())).toBe('image/webp');
  });

  it.each([
    { label: 'a large square image', width: 4096, height: 4096 },
    { label: 'a wide non-square image', width: 1024, height: 64 },
    { label: 'a tall non-square image', width: 64, height: 1024 },
    { label: 'a one-pixel image', width: 1, height: 1 },
  ])('recognizes $label - the format is sniffed without regard to dimensions (PNG)', ({ width, height }) => {
    expect(sniffImageMimeType(buildPngBuffer(width, height))).toBe('image/png');
  });

  it.each([
    { label: 'a large square image', width: 4096, height: 4096 },
    { label: 'a wide non-square image', width: 1024, height: 64 },
  ])('recognizes $label - the format is sniffed without regard to dimensions (WebP)', ({ width, height }) => {
    expect(sniffImageMimeType(buildWebpVp8xBuffer(width, height))).toBe('image/webp');
  });

  it('returns undefined for a buffer that is neither PNG nor WebP', () => {
    expect(sniffImageMimeType(Buffer.from('not an image, just some bytes that happen to be long enough'))).toBeUndefined();
  });

  it('returns undefined for a JPEG, which is not a supported thumbnail format', () => {
    const jpegSoiAndApp0 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01]);

    expect(sniffImageMimeType(jpegSoiAndApp0)).toBeUndefined();
  });

  it('returns undefined for an SVG, which is text that a browser would otherwise execute', () => {
    expect(sniffImageMimeType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'))).toBeUndefined();
  });

  it('returns undefined for a truncated PNG signature', () => {
    expect(sniffImageMimeType(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBeUndefined();
  });

  it('returns undefined for an empty buffer', () => {
    expect(sniffImageMimeType(Buffer.alloc(0))).toBeUndefined();
  });

  it('returns undefined for a RIFF/WEBP container whose first chunk is not a VP8 bitstream', () => {
    const riffWebpWithAnimChunk = Buffer.concat([
      Buffer.from('RIFF', 'ascii'),
      Buffer.alloc(4),
      Buffer.from('WEBP', 'ascii'),
      Buffer.from('ANIM', 'ascii'),
      Buffer.alloc(16),
    ]);

    expect(sniffImageMimeType(riffWebpWithAnimChunk)).toBeUndefined();
  });

  it('returns undefined for a RIFF container that is not a WEBP (e.g. a WAV file)', () => {
    const riffWave = Buffer.concat([Buffer.from('RIFF', 'ascii'), Buffer.alloc(4), Buffer.from('WAVE', 'ascii'), Buffer.alloc(16)]);

    expect(sniffImageMimeType(riffWave)).toBeUndefined();
  });

  it('returns undefined for a RIFF/WEBP header truncated before its first chunk FourCC', () => {
    const truncated = Buffer.concat([Buffer.from('RIFF', 'ascii'), Buffer.alloc(4), Buffer.from('WEBP', 'ascii'), Buffer.from('VP', 'ascii')]);

    expect(sniffImageMimeType(truncated)).toBeUndefined();
  });
});
