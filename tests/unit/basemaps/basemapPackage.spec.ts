import jsZip from 'jszip';
import { describe, it, expect } from 'vitest';
import { Domain, ProductType } from '@map-colonies/types';
import { SourceType } from '@map-colonies/app-shared';
import { writeBasemapPackage } from '@src/basemaps/packaging/basemapPackageWriter';
import { readBasemapPackage } from '@src/basemaps/packaging/basemapPackageReader';
import type { PortableBasemap } from '@src/basemaps/models/types';
import { buildImageBuffer } from '@tests/helpers/imageBuffers';

function buildPortable(overrides: Partial<PortableBasemap> = {}): PortableBasemap {
  return {
    name: 'Satellite Europe',
    isCurrent: true,
    isForPreview: false,
    thumbnail: { file: 'thumbnail.png' },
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
  it('should write a package and read back the same portable basemap and thumbnail', async () => {
    const portable = buildPortable();
    const pngBuffer = buildImageBuffer();

    const zipBuffer = await writeBasemapPackage(portable, pngBuffer);
    const parsed = await readBasemapPackage(zipBuffer);

    expect(parsed.portable).toEqual(portable);
    expect(parsed.thumbnail.buffer).toEqual(pngBuffer);
    expect(parsed.thumbnail.mimeType).toBe('image/png');
    expect(parsed.thumbnail).not.toHaveProperty('width');
    expect(parsed.thumbnail).not.toHaveProperty('height');
  });

  it('should round-trip a WebP thumbnail, taking its format from the packed file name', async () => {
    const portable = buildPortable({ thumbnail: { file: 'thumbnail.webp' } });
    const webpBuffer = buildImageBuffer();

    const parsed = await readBasemapPackage(await writeBasemapPackage(portable, webpBuffer));

    expect(parsed.portable).toEqual(portable);
    expect(parsed.thumbnail).toEqual({ mimeType: 'image/webp', buffer: webpBuffer });
  });

  it('should reject an archive that is not a valid ZIP', async () => {
    await expect(readBasemapPackage(Buffer.from('not a zip'))).rejects.toThrow(/not a valid ZIP/);
  });

  it('should reject an archive missing basemap.json', async () => {
    const zip = new jsZip();
    zip.file('thumbnail.png', buildImageBuffer());
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });

    await expect(readBasemapPackage(buffer)).rejects.toThrow(/missing basemap\.json/);
  });

  it('should reject a nested-directory entry name (not a bare file name)', async () => {
    const zip = new jsZip();
    zip.file('basemap.json', JSON.stringify(buildPortable()));
    zip.file('nested/evil.txt', 'nope');
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });

    await expect(readBasemapPackage(buffer)).rejects.toThrow(/unsafe entry path/);
  });

  it.each(['a larger square thumbnail', 'a non-square (wide) thumbnail', 'a non-square (tall) thumbnail', 'a single-pixel thumbnail'])(
    'should accept %s - thumbnails are no longer restricted to a fixed pixel size',
    async () => {
      const portable = buildPortable();
      const thumbnail = buildImageBuffer();

      const parsed = await readBasemapPackage(await writeBasemapPackage(portable, thumbnail));

      expect(parsed.thumbnail).toEqual({ mimeType: 'image/png', buffer: thumbnail });
    }
  );

  it('should import a package written before the manifest dropped thumbnail width/height, ignoring the obsolete metadata', async () => {
    const legacyManifest = { ...buildPortable(), thumbnail: { file: 'thumbnail.png', width: 128, height: 128 } };
    const zip = new jsZip();
    zip.file('basemap.json', JSON.stringify(legacyManifest));
    zip.file('thumbnail.png', buildImageBuffer());
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });

    const parsed = await readBasemapPackage(buffer);

    expect(parsed.portable.thumbnail).toEqual({ file: 'thumbnail.png', width: 128, height: 128 });
    expect(parsed.thumbnail).toEqual({ mimeType: 'image/png', buffer: buildImageBuffer() });
  });

  it('should reject malformed JSON in basemap.json', async () => {
    const zip = new jsZip();
    zip.file('basemap.json', '{ not valid json');
    zip.file('thumbnail.png', buildImageBuffer());
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });

    await expect(readBasemapPackage(buffer)).rejects.toThrow(/not valid JSON/);
  });

  it('should reject an archive with too many entries', async () => {
    const zip = new jsZip();
    zip.file('basemap.json', JSON.stringify(buildPortable()));
    zip.file('thumbnail.png', buildImageBuffer());
    const tooManyExtraFiles = 15;
    for (let index = 0; index < tooManyExtraFiles; index++) {
      zip.file(`extra-${index}.txt`, 'padding');
    }
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });

    await expect(readBasemapPackage(buffer)).rejects.toThrow(/too many entries/);
  });

  it('should reject an archive missing the thumbnail file referenced by basemap.json', async () => {
    const zip = new jsZip();
    zip.file('basemap.json', JSON.stringify(buildPortable()));
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });

    await expect(readBasemapPackage(buffer)).rejects.toThrow(/missing the thumbnail file/);
  });

  it('should reject an archive whose total uncompressed size exceeds the safety limit', async () => {
    const zip = new jsZip();
    const portable = buildPortable();
    zip.file('basemap.json', JSON.stringify(portable));
    const oversizedBytes = 11 * 1024 * 1024;
    zip.file('thumbnail.png', Buffer.concat([buildImageBuffer(), Buffer.alloc(oversizedBytes)]));
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });

    await expect(readBasemapPackage(buffer)).rejects.toThrow(/too large/);
  });

  it.each([
    ['an SVG, whose rendering would run the script it may carry', 'thumbnail.svg'],
    ['a name with no extension', 'thumbnail'],
    ['an extension that is not an image one', 'thumbnail.html'],
    ['an extension mime-db does not know', 'thumbnail.madeup'],
  ])('should reject a package whose basemap.json names the thumbnail %s', async (_label, file) => {
    const zip = new jsZip();
    zip.file('basemap.json', JSON.stringify(buildPortable({ thumbnail: { file } })));
    zip.file(file, buildImageBuffer());
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });

    await expect(readBasemapPackage(buffer)).rejects.toThrow(/is not that of an image format other than SVG/);
  });

  it.each([
    ['JPEG', 'thumbnail.jpg', 'image/jpeg'],
    ['GIF', 'thumbnail.gif', 'image/gif'],
    ['AVIF', 'thumbnail.avif', 'image/avif'],
    ['BMP', 'thumbnail.bmp', 'image/bmp'],
  ])('should read back a %s thumbnail, taking its media type from the packed file name', async (_label, file, expectedMimeType) => {
    const portable = buildPortable({ thumbnail: { file } });
    const thumbnail = buildImageBuffer();

    const parsed = await readBasemapPackage(await writeBasemapPackage(portable, thumbnail));

    expect(parsed.thumbnail).toEqual({ mimeType: expectedMimeType, buffer: thumbnail });
  });

  it('should reject a layer missing id/order', async () => {
    const portable = buildPortable();
    const zip = new jsZip();
    zip.file('basemap.json', JSON.stringify({ ...portable, layers: [{ opacity: 1, source: portable.layers[0]?.source }] }));
    zip.file('thumbnail.png', buildImageBuffer());
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });

    await expect(readBasemapPackage(buffer)).rejects.toThrow(/missing id/);
  });

  it.each([
    ['ids', { id: 'layer-1' }, /basemap\.json has conflicting layers: duplicate layer id "layer-1"/],
    ['orders', { order: 0 }, /basemap\.json has conflicting layers: duplicate layer order 0 \(layers "layer-1", "layer-2"\)/],
  ])('should reject duplicate layer %s in the package', async (_name, override, expected) => {
    const portable = buildPortable();
    const [first, second] = portable.layers as [PortableBasemap['layers'][number], PortableBasemap['layers'][number]];
    const buffer = await writeBasemapPackage({ ...portable, layers: [first, { ...second, ...override }] }, buildImageBuffer());

    await expect(readBasemapPackage(buffer)).rejects.toMatchObject({ statusCode: 400, message: expect.stringMatching(expected) as unknown });
  });

  it('should reject an EXTERNAL layer with an unrecognized protocol', async () => {
    const portable = buildPortable();
    const badLayer = {
      id: 'l1',
      order: 0,
      opacity: 1,
      source: { type: SourceType.EXTERNAL, details: { protocol: 'FTP', name: 'n', url: 'https://example.com' } },
    };
    const zip = new jsZip();
    zip.file('basemap.json', JSON.stringify({ ...portable, layers: [badLayer] }));
    zip.file('thumbnail.png', buildImageBuffer());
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
  ])('should reject a layer whose source is %s', async (_label, source, expectedError) => {
    const portable = buildPortable();
    const zip = new jsZip();
    zip.file('basemap.json', JSON.stringify({ ...portable, layers: [{ id: 'l1', order: 0, opacity: 1, source }] }));
    zip.file('thumbnail.png', buildImageBuffer());
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });

    await expect(readBasemapPackage(buffer)).rejects.toThrow(expectedError);
  });

  it.each([
    ['no productId', { productType: 'Orthophoto' }],
    ['a null productId', { productId: null, productType: 'Orthophoto' }],
    ['an empty uniqueness', {}],
  ])('should reject a CATALOG_RESOURCE layer with %s (productId/productType are now required)', async (_label, uniqueness) => {
    const portable = buildPortable();
    const zip = new jsZip();
    zip.file(
      'basemap.json',
      JSON.stringify({
        ...portable,
        layers: [{ id: 'l1', order: 0, opacity: 1, source: { type: 'CATALOG_RESOURCE', domain: 'RASTER', uniqueness } }],
      })
    );
    zip.file('thumbnail.png', buildImageBuffer());
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });

    await expect(readBasemapPackage(buffer)).rejects.toThrow(/productId\/productType are required strings/);
  });

  it('should accept a CATALOG_RESOURCE layer with a full uniqueness', async () => {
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
    zip.file('thumbnail.png', buildImageBuffer());
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });

    await expect(readBasemapPackage(buffer)).resolves.toMatchObject({ portable: { layers: [{ source: { uniqueness } }] } });
  });

  it('should reject a CATALOG_RESOURCE layer whose uniqueness values have the wrong JSON type', async () => {
    const portable = buildPortable();
    const zip = new jsZip();
    zip.file(
      'basemap.json',
      JSON.stringify({
        ...portable,
        layers: [{ id: 'l1', order: 0, opacity: 1, source: { type: 'CATALOG_RESOURCE', domain: 'RASTER', uniqueness: { productId: 12345 } } }],
      })
    );
    zip.file('thumbnail.png', buildImageBuffer());
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });

    await expect(readBasemapPackage(buffer)).rejects.toThrow(/productId\/productType are required strings/);
  });

  it('should reject a layer with an unrecognized source.type', async () => {
    const portable = buildPortable();
    const badLayer = { id: 'l1', order: 0, opacity: 1, source: { type: 'SOMETHING_ELSE' } };
    const zip = new jsZip();
    zip.file('basemap.json', JSON.stringify({ ...portable, layers: [badLayer] }));
    zip.file('thumbnail.png', buildImageBuffer());
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });

    await expect(readBasemapPackage(buffer)).rejects.toThrow(/not a recognized source type/);
  });
});
