import jsZip from 'jszip';
import { describe, it, expect } from 'vitest';
import { Domain, ProductType } from '@map-colonies/types';
import { SourceType } from '@map-colonies/app-shared';
import { writeBasemapPackage } from '@src/basemaps/packaging/basemapPackageWriter';
import { readBasemapPackage } from '@src/basemaps/packaging/basemapPackageReader';
import type { PortableBasemap } from '@src/basemaps/models/types';

const DIMENSION = 128;

function buildPngBuffer(): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunkLength = Buffer.alloc(4);
  chunkLength.writeUInt32BE(13);
  const chunkType = Buffer.from('IHDR', 'ascii');
  const width = Buffer.alloc(4);
  width.writeUInt32BE(DIMENSION);
  const height = Buffer.alloc(4);
  height.writeUInt32BE(DIMENSION);
  const rest = Buffer.alloc(9);
  return Buffer.concat([signature, chunkLength, chunkType, width, height, rest]);
}

function buildPortable(overrides: Partial<PortableBasemap> = {}): PortableBasemap {
  return {
    name: 'Satellite Europe',
    isCurrent: true,
    isForPreview: false,
    thumbnail: { file: 'thumbnail.png', width: DIMENSION, height: DIMENSION },
    layers: [
      {
        id: 'layer-1',
        order: 0,
        opacity: 1,
        shouldBeUsedInModelDraping: true,
        source: {
          type: SourceType.CATALOG_RESOURCE,
          domain: Domain.RASTER,
          uniqueness: { productId: '12345', productType: ProductType.ORTHOPHOTO },
        },
      },
      {
        id: 'layer-2',
        order: 1,
        opacity: 0.7,
        source: { type: SourceType.EXTERNAL, details: { protocol: 'XYZ', name: 'Google Satellite', url: 'https://example.com/{z}/{x}/{y}' } },
      },
    ],
    ...overrides,
  };
}

describe('basemap package write/read round-trip', () => {
  it('writes a package and reads back the same portable basemap and thumbnail', async () => {
    const portable = buildPortable();
    const pngBuffer = buildPngBuffer();

    const zipBuffer = await writeBasemapPackage(portable, pngBuffer);
    const parsed = await readBasemapPackage(zipBuffer);

    expect(parsed.portable).toEqual(portable);
    expect(parsed.thumbnail.buffer).toEqual(pngBuffer);
    expect(parsed.thumbnail.mimeType).toBe('image/png');
    expect(parsed.thumbnail.width).toBe(DIMENSION);
    expect(parsed.thumbnail.height).toBe(DIMENSION);
  });

  it('rejects an archive that is not a valid ZIP', async () => {
    await expect(readBasemapPackage(Buffer.from('not a zip'))).rejects.toThrow(/not a valid ZIP/);
  });

  it('rejects an archive missing basemap.json', async () => {
    const zip = new jsZip();
    zip.file('thumbnail.png', buildPngBuffer());
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });

    await expect(readBasemapPackage(buffer)).rejects.toThrow(/missing basemap\.json/);
  });

  it('rejects a nested-directory entry name (not a bare file name)', async () => {
    // A `..`-prefixed entry does not survive a real ZIP round-trip (jszip itself normalizes it away
    // on read, which is reassuring but means it can't be used to exercise our own check) - a nested
    // path does survive, and must still be rejected by `isSafeEntryName`.
    const zip = new jsZip();
    zip.file('basemap.json', JSON.stringify(buildPortable()));
    zip.file('nested/evil.txt', 'nope');
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });

    await expect(readBasemapPackage(buffer)).rejects.toThrow(/unsafe entry path/);
  });

  it('rejects a thumbnail whose declared dimensions are not 128x128', async () => {
    const zip = new jsZip();
    const portable = buildPortable();
    zip.file('basemap.json', JSON.stringify(portable));

    const oversizedPng = Buffer.alloc(buildPngBuffer().length);
    buildPngBuffer().copy(oversizedPng);
    const biggerSize = 256;
    oversizedPng.writeUInt32BE(biggerSize, 16);
    oversizedPng.writeUInt32BE(biggerSize, 20);
    zip.file('thumbnail.png', oversizedPng);

    const buffer = await zip.generateAsync({ type: 'nodebuffer' });

    await expect(readBasemapPackage(buffer)).rejects.toThrow(/128x128/);
  });

  it('rejects malformed JSON in basemap.json', async () => {
    const zip = new jsZip();
    zip.file('basemap.json', '{ not valid json');
    zip.file('thumbnail.png', buildPngBuffer());
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });

    await expect(readBasemapPackage(buffer)).rejects.toThrow(/not valid JSON/);
  });

  it('rejects an archive with too many entries', async () => {
    const zip = new jsZip();
    zip.file('basemap.json', JSON.stringify(buildPortable()));
    zip.file('thumbnail.png', buildPngBuffer());
    const tooManyExtraFiles = 15;
    for (let index = 0; index < tooManyExtraFiles; index++) {
      zip.file(`extra-${index}.txt`, 'padding');
    }
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });

    await expect(readBasemapPackage(buffer)).rejects.toThrow(/too many entries/);
  });

  it('rejects an archive missing the thumbnail file referenced by basemap.json', async () => {
    const zip = new jsZip();
    zip.file('basemap.json', JSON.stringify(buildPortable()));
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });

    await expect(readBasemapPackage(buffer)).rejects.toThrow(/missing the thumbnail file/);
  });

  it('rejects an archive whose total uncompressed size exceeds the safety limit', async () => {
    const zip = new jsZip();
    const portable = buildPortable();
    zip.file('basemap.json', JSON.stringify(portable));
    const oversizedBytes = 11 * 1024 * 1024;
    zip.file('thumbnail.png', Buffer.concat([buildPngBuffer(), Buffer.alloc(oversizedBytes)]));
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });

    await expect(readBasemapPackage(buffer)).rejects.toThrow(/too large/);
  });

  it('rejects a thumbnail file that is not a valid image at all', async () => {
    const zip = new jsZip();
    zip.file('basemap.json', JSON.stringify(buildPortable()));
    zip.file('thumbnail.png', Buffer.from('definitely not an image'));
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });

    await expect(readBasemapPackage(buffer)).rejects.toThrow(/not a valid PNG or WebP/);
  });

  it('rejects a layer missing id/order', async () => {
    const portable = buildPortable();
    const zip = new jsZip();
    zip.file('basemap.json', JSON.stringify({ ...portable, layers: [{ opacity: 1, source: portable.layers[0]?.source }] }));
    zip.file('thumbnail.png', buildPngBuffer());
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });

    await expect(readBasemapPackage(buffer)).rejects.toThrow(/missing id/);
  });

  it.each([
    ['ids', { id: 'layer-1' }, /basemap\.json has conflicting layers: duplicate layer id "layer-1"/],
    ['orders', { order: 0 }, /basemap\.json has conflicting layers: duplicate layer order 0 \(layers "layer-1", "layer-2"\)/],
  ])('should reject duplicate layer %s in the package', async (_name, override, expected) => {
    const portable = buildPortable();
    const [first, second] = portable.layers as [PortableBasemap['layers'][number], PortableBasemap['layers'][number]];
    const buffer = await writeBasemapPackage({ ...portable, layers: [first, { ...second, ...override }] }, buildPngBuffer());

    await expect(readBasemapPackage(buffer)).rejects.toMatchObject({ statusCode: 400, message: expect.stringMatching(expected) as unknown });
  });

  it('rejects an EXTERNAL layer with an unrecognized protocol', async () => {
    const portable = buildPortable();
    const badLayer = {
      id: 'l1',
      order: 0,
      opacity: 1,
      source: { type: SourceType.EXTERNAL, details: { protocol: 'FTP', name: 'n', url: 'https://example.com' } },
    };
    const zip = new jsZip();
    zip.file('basemap.json', JSON.stringify({ ...portable, layers: [badLayer] }));
    zip.file('thumbnail.png', buildPngBuffer());
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });

    await expect(readBasemapPackage(buffer)).rejects.toThrow(/unknown protocol/);
  });

  it.each([
    ['the legacy RASTER_RESOURCE shape', { type: 'RASTER_RESOURCE', productId: 'p', productType: 'Orthophoto' }, /not a recognized source type/],
    [
      'an output-shaped source (status/layer/capabilities instead of uniqueness)',
      { type: 'CATALOG_RESOURCE', domain: 'RASTER', status: 'RESOLVED', layer: {}, capabilities: {} },
      /uniqueness/,
    ],
    [
      'a CATALOG_RESOURCE with an unsupported domain',
      { type: 'CATALOG_RESOURCE', domain: 'VECTOR', uniqueness: { productId: 'p', productType: 'Orthophoto' } },
      /domain/,
    ],
    ['a CATALOG_RESOURCE missing uniqueness', { type: 'CATALOG_RESOURCE', domain: 'RASTER' }, /uniqueness/],
  ])('rejects a layer whose source is %s', async (_label, source, expectedError) => {
    const portable = buildPortable();
    const zip = new jsZip();
    zip.file('basemap.json', JSON.stringify({ ...portable, layers: [{ id: 'l1', order: 0, opacity: 1, source }] }));
    zip.file('thumbnail.png', buildPngBuffer());
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });

    await expect(readBasemapPackage(buffer)).rejects.toThrow(expectedError);
  });

  it.each([
    ['no productId', { productType: 'Orthophoto' }],
    ['a null productId', { productId: null, productType: 'Orthophoto' }],
    ['an empty uniqueness', {}],
  ])('rejects a CATALOG_RESOURCE layer with %s (productId/productType are now required)', async (_label, uniqueness) => {
    const portable = buildPortable();
    const zip = new jsZip();
    zip.file(
      'basemap.json',
      JSON.stringify({
        ...portable,
        layers: [{ id: 'l1', order: 0, opacity: 1, source: { type: 'CATALOG_RESOURCE', domain: 'RASTER', uniqueness } }],
      })
    );
    zip.file('thumbnail.png', buildPngBuffer());
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });

    await expect(readBasemapPackage(buffer)).rejects.toThrow(/productId\/productType are required strings/);
  });

  it('accepts a CATALOG_RESOURCE layer with a full uniqueness', async () => {
    const portable = buildPortable();
    const uniqueness = { productId: 'p', productType: 'Orthophoto' };
    const zip = new jsZip();
    zip.file(
      'basemap.json',
      JSON.stringify({
        ...portable,
        layers: [{ id: 'l1', order: 0, opacity: 1, source: { type: 'CATALOG_RESOURCE', domain: 'RASTER', uniqueness } }],
      })
    );
    zip.file('thumbnail.png', buildPngBuffer());
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });

    await expect(readBasemapPackage(buffer)).resolves.toMatchObject({ portable: { layers: [{ source: { uniqueness } }] } });
  });

  it('rejects a CATALOG_RESOURCE layer whose uniqueness values have the wrong JSON type', async () => {
    const portable = buildPortable();
    const zip = new jsZip();
    zip.file(
      'basemap.json',
      JSON.stringify({
        ...portable,
        layers: [{ id: 'l1', order: 0, opacity: 1, source: { type: 'CATALOG_RESOURCE', domain: 'RASTER', uniqueness: { productId: 12345 } } }],
      })
    );
    zip.file('thumbnail.png', buildPngBuffer());
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });

    await expect(readBasemapPackage(buffer)).rejects.toThrow(/productId\/productType are required strings/);
  });

  it('rejects a layer with an unrecognized source.type', async () => {
    const portable = buildPortable();
    const badLayer = { id: 'l1', order: 0, opacity: 1, source: { type: 'SOMETHING_ELSE' } };
    const zip = new jsZip();
    zip.file('basemap.json', JSON.stringify({ ...portable, layers: [badLayer] }));
    zip.file('thumbnail.png', buildPngBuffer());
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });

    await expect(readBasemapPackage(buffer)).rejects.toThrow(/not a recognized source type/);
  });
});
