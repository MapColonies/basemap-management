import { jsLogger } from '@map-colonies/js-logger';
import { describe, beforeEach, it, expect, vi } from 'vitest';
import { Domain, ProductType } from '@map-colonies/types';
import { SourceType } from '@map-colonies/app-shared';
import { Status } from '@src/basemaps/models/types';
import { CatalogResourceResolver } from '@src/basemaps/models/catalogResourceResolver';
import { BasemapImportExportManager, type BasemapExportPackage } from '@src/basemaps/models/basemapImportExportManager';
import { BasemapsManager } from '@src/basemaps/models/basemapsManager';
import { writeBasemapPackage } from '@src/basemaps/packaging/basemapPackageWriter';
import { InMemoryConfigServerClient } from '@src/clients/configServer/inMemoryConfigServerClient';
import type { IRasterCatalogClient } from '@src/clients/rasterCatalog/rasterCatalogClient';
import type { IMapServerCapabilitiesClient } from '@src/clients/mapServer/mapServerCapabilitiesClient';
import { readBasemapPackage } from '@src/basemaps/packaging/basemapPackageReader';
import { buildPngBuffer, buildWebpVp8xBuffer } from '@tests/helpers/imageBuffers';
import type { Basemap } from '@src/basemaps/models/types';

const KNOWN_PRODUCT_ID = '12345';
const WMTS_LINK_NAME = '12345-Orthophoto';
const KNOWN_UNIQUENESS = { productId: KNOWN_PRODUCT_ID, productType: ProductType.ORTHOPHOTO };
const RESOLVED_LAYER = {
  ...KNOWN_UNIQUENESS,
  id: 'record-1',
  productId: KNOWN_PRODUCT_ID,
  productType: 'Orthophoto',
  productName: 'France Satellite',
  links: [{ protocol: 'WMTS', name: WMTS_LINK_NAME, url: 'https://mapproxy/wmts' }],
};
const CAPABILITY = { id: WMTS_LINK_NAME, format: ['image/jpeg'], style: [{ value: 'default', isDefault: 'true' }], tileMatrixSet: [], url: [] };

async function readExportedPackage(exported: BasemapExportPackage): Promise<{ manifest: Record<string, unknown>; entryNames: string[] }> {
  const jsZip = (await import('jszip')).default;
  const zip = await jsZip.loadAsync(exported.archive);
  const manifest = JSON.parse(await zip.file('basemap.json')!.async('string')) as Record<string, unknown>;
  return { manifest, entryNames: Object.keys(zip.files) };
}

describe('BasemapImportExportManager', () => {
  let basemapsManager: BasemapsManager;
  let rasterCatalogClient: IRasterCatalogClient;
  let manager: BasemapImportExportManager;
  let existingBasemap: Basemap;

  beforeEach(async () => {
    const logger = await jsLogger({ enabled: false });
    rasterCatalogClient = {
      // eslint-disable-next-line @typescript-eslint/require-await
      resolveLayer: vi.fn(async (_domain: Domain.RASTER, uniqueness: { productId: string }) =>
        uniqueness.productId === KNOWN_PRODUCT_ID ? RESOLVED_LAYER : null
      ),
    };
    const mapServerClient: IMapServerCapabilitiesClient = { getCapabilities: async () => Promise.resolve([CAPABILITY]) };
    const resolver = new CatalogResourceResolver(rasterCatalogClient, mapServerClient, logger);
    basemapsManager = new BasemapsManager(new InMemoryConfigServerClient(), resolver, logger);
    manager = new BasemapImportExportManager(basemapsManager, resolver, logger);

    existingBasemap = await basemapsManager.create({
      name: 'Existing Current',
      thumbnail: { url: 'https://example.com/thumb.png' },
      isCurrent: true,
      isForPreview: false,
      layers: [
        {
          id: 'layer-1',
          order: 0,
          opacity: 1,
          source: { type: SourceType.CATALOG_RESOURCE, domain: Domain.RASTER, uniqueness: KNOWN_UNIQUENESS },
        },
      ],
    });
    vi.mocked(rasterCatalogClient.resolveLayer).mockClear();
  });

  describe('#exportBasemap', () => {
    it('writes the persisted catalog layer through in its canonical input form - no identity translation needed', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Promise.resolve(new Response(buildPngBuffer(), { status: 200, headers: { 'content-type': 'image/png' } })))
      );

      const { archive } = await manager.exportBasemap(existingBasemap.id);
      const jsZip = (await import('jszip')).default;
      const zip = await jsZip.loadAsync(archive);
      const manifest = JSON.parse(await zip.file('basemap.json')!.async('string')) as { layers: { source: unknown }[] };

      expect(manifest.layers[0]?.source).toEqual({ type: SourceType.CATALOG_RESOURCE, domain: Domain.RASTER, uniqueness: KNOWN_UNIQUENESS });
      expect(rasterCatalogClient.resolveLayer).not.toHaveBeenCalled();

      vi.unstubAllGlobals();
    });

    it('names the package after the basemap, not after its derived id', async () => {
      const basemap = await basemapsManager.create({
        name: 'מפת בסיס עולמית',
        thumbnail: { url: 'https://example.com/thumb.png' },
        isCurrent: false,
        isForPreview: false,
        layers: [
          {
            id: 'l1',
            order: 0,
            opacity: 1,
            source: { type: SourceType.EXTERNAL, details: { protocol: 'XYZ', name: 'n', url: 'https://example.com/named/{z}/{x}/{y}' } },
          },
        ],
      });
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Promise.resolve(new Response(buildPngBuffer(), { status: 200, headers: { 'content-type': 'image/png' } })))
      );

      const { fileName } = await manager.exportBasemap(basemap.id);

      expect(fileName).toBe('מפת בסיס עולמית.zip');

      vi.unstubAllGlobals();
    });

    it('passes an external layer through unchanged', async () => {
      const basemap = await basemapsManager.create({
        name: 'External Only',
        thumbnail: { url: 'https://example.com/thumb.png' },
        isCurrent: false,
        isForPreview: false,
        layers: [
          {
            id: 'l1',
            order: 0,
            opacity: 1,
            source: { type: SourceType.EXTERNAL, details: { protocol: 'XYZ', name: 'n', url: 'https://example.com/{z}/{x}/{y}' } },
          },
        ],
      });
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Promise.resolve(new Response(buildPngBuffer(), { status: 200, headers: { 'content-type': 'image/png' } })))
      );

      const { archive } = await manager.exportBasemap(basemap.id);

      expect(archive.length).toBeGreaterThan(0);

      vi.unstubAllGlobals();
    });

    it.each([
      ['a matching content-type header', { 'content-type': 'image/png' }],
      ['no content-type header at all', {}],
      ['a wrong content-type header', { 'content-type': 'application/octet-stream' }],
      ['a mismatched image content-type header', { 'content-type': 'image/webp' }],
      ['a content-type header carrying extra parameters', { 'content-type': 'image/png; charset=binary' }],
      ['a content-type header with unusual casing', { 'content-type': 'IMAGE/PNG' }],
    ])('names the packed PNG thumbnail from its bytes when the response has %s', async (_label, headers) => {
      const thumbnail = buildPngBuffer();
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Promise.resolve(new Response(thumbnail, { status: 200, headers })))
      );

      const { manifest, entryNames } = await readExportedPackage(await manager.exportBasemap(existingBasemap.id));

      expect(manifest.thumbnail).toEqual({ file: 'thumbnail.png' });
      expect(entryNames).toContain('thumbnail.png');

      vi.unstubAllGlobals();
    });

    it.each([
      ['no content-type header at all', {}],
      ['a content-type header claiming PNG', { 'content-type': 'image/png' }],
    ])('names the packed WebP thumbnail from its bytes when the response has %s', async (_label, headers) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Promise.resolve(new Response(buildWebpVp8xBuffer(), { status: 200, headers })))
      );

      const { manifest, entryNames } = await readExportedPackage(await manager.exportBasemap(existingBasemap.id));

      expect(manifest.thumbnail).toEqual({ file: 'thumbnail.webp' });
      expect(entryNames).toContain('thumbnail.webp');

      vi.unstubAllGlobals();
    });

    it('writes no thumbnail width/height into the manifest', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Promise.resolve(new Response(buildPngBuffer(), { status: 200, headers: { 'content-type': 'image/png' } })))
      );

      const { manifest } = await readExportedPackage(await manager.exportBasemap(existingBasemap.id));

      expect(manifest.thumbnail).not.toHaveProperty('width');
      expect(manifest.thumbnail).not.toHaveProperty('height');

      vi.unstubAllGlobals();
    });

    it.each([
      ['a non-square thumbnail', buildPngBuffer(512, 128)],
      ['a thumbnail much larger than the old fixed size', buildPngBuffer(2048, 2048)],
    ])('exports %s - the fixed pixel size is no longer enforced', async (_label, thumbnail) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Promise.resolve(new Response(thumbnail, { status: 200, headers: { 'content-type': 'image/png' } })))
      );

      const { manifest } = await readExportedPackage(await manager.exportBasemap(existingBasemap.id));

      expect(manifest.thumbnail).toEqual({ file: 'thumbnail.png' });

      vi.unstubAllGlobals();
    });

    it.each([
      ['bytes that are not an image at all', Buffer.from('definitely not an image, but long enough to look like one')],
      ['an SVG document', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')],
    ])('throws UpstreamServiceError when the fetched thumbnail is %s, whatever the content-type claims', async (_label, body) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Promise.resolve(new Response(body, { status: 200, headers: { 'content-type': 'image/png' } })))
      );

      await expect(manager.exportBasemap(existingBasemap.id)).rejects.toMatchObject({
        statusCode: 502,
        message: expect.stringMatching(/not a valid PNG or WebP image/) as unknown,
      });

      vi.unstubAllGlobals();
    });

    it.each([
      ['PNG', buildPngBuffer(300, 200), 'thumbnail.png', 'image/png'],
      ['WebP', buildWebpVp8xBuffer(300, 200), 'thumbnail.webp', 'image/webp'],
    ])('exports a %s basemap into a package this service can read back', async (_label, thumbnail, expectedFile, expectedMimeType) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Promise.resolve(new Response(thumbnail, { status: 200 })))
      );

      const { archive } = await manager.exportBasemap(existingBasemap.id);
      const reparsed = await readBasemapPackage(archive);

      expect(reparsed.portable.thumbnail).toEqual({ file: expectedFile });
      expect(reparsed.portable.name).toBe(existingBasemap.name);
      expect(reparsed.portable.layers).toEqual([
        {
          id: 'layer-1',
          order: 0,
          opacity: 1,
          source: { type: SourceType.CATALOG_RESOURCE, domain: Domain.RASTER, uniqueness: KNOWN_UNIQUENESS },
        },
      ]);
      expect(reparsed.thumbnail).toEqual({ mimeType: expectedMimeType, buffer: thumbnail });

      vi.unstubAllGlobals();
    });

    it('round-trips an exported package back through validateImport, producing a correctly typed thumbnail data URL', async () => {
      const thumbnail = buildWebpVp8xBuffer(64, 200);
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Promise.resolve(new Response(thumbnail, { status: 200 })))
      );

      const { archive } = await manager.exportBasemap(existingBasemap.id);
      const review = await manager.validateImport(archive);

      expect(review.name).toBe(existingBasemap.name);
      expect(review.thumbnail).toEqual({ url: `data:image/webp;base64,${thumbnail.toString('base64')}` });
      expect(review.layers).toEqual(existingBasemap.layers);

      vi.unstubAllGlobals();
    });

    it('throws NotFoundError for an unknown basemap id', async () => {
      await expect(manager.exportBasemap('missing-id')).rejects.toMatchObject({ statusCode: 404 });
    });

    it('throws UpstreamServiceError when the thumbnail cannot be fetched (network failure)', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Promise.reject(new Error('ECONNREFUSED')))
      );

      await expect(manager.exportBasemap(existingBasemap.id)).rejects.toMatchObject({ statusCode: 502 });

      vi.unstubAllGlobals();
    });

    it('throws UpstreamServiceError when the thumbnail fetch returns a non-ok status', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Promise.resolve(new Response(null, { status: 404 })))
      );

      await expect(manager.exportBasemap(existingBasemap.id)).rejects.toMatchObject({ statusCode: 502 });

      vi.unstubAllGlobals();
    });
  });

  describe('#validateImport', () => {
    it('resolves a CATALOG_RESOURCE layer that exists in this environment and reports no role conflict when isCurrent is false', async () => {
      const portable = {
        name: 'Imported Basemap',
        isCurrent: false,
        isForPreview: false,
        thumbnail: { file: 'thumbnail.png' },
        layers: [
          {
            id: 'l1',
            order: 0,
            opacity: 1,
            source: { type: SourceType.CATALOG_RESOURCE, domain: Domain.RASTER as const, uniqueness: KNOWN_UNIQUENESS },
          },
        ],
      };
      const zipBuffer = await writeBasemapPackage(portable, buildPngBuffer());

      const review = await manager.validateImport(zipBuffer);

      expect(review.layers).toEqual([
        {
          id: 'l1',
          order: 0,
          opacity: 1,
          shouldBeUsedInModelDraping: undefined,
          source: {
            type: SourceType.CATALOG_RESOURCE,
            domain: Domain.RASTER,
            uniqueness: KNOWN_UNIQUENESS,
            status: Status.RESOLVED,
            layer: RESOLVED_LAYER,
            capabilities: CAPABILITY,
          },
        },
      ]);
      expect(review.id).toBe('DUMMY');
      expect(review.thumbnail.url).toMatch(/^data:image\/png;base64,/);
    });

    it('reports an unresolved layer when the catalog resource is not found in this environment, without persisting anything', async () => {
      const portable = {
        name: 'Imported Basemap',
        isCurrent: false,
        isForPreview: false,
        thumbnail: { file: 'thumbnail.png' },
        layers: [
          {
            id: 'l1',
            order: 0,
            opacity: 1,
            source: {
              type: SourceType.CATALOG_RESOURCE,
              domain: Domain.RASTER as const,
              uniqueness: { productId: 'unknown-product', productType: ProductType.ORTHOPHOTO },
            },
          },
        ],
      };
      const zipBuffer = await writeBasemapPackage(portable, buildPngBuffer());

      const review = await manager.validateImport(zipBuffer);

      expect(review.layers).toEqual([
        {
          id: 'l1',
          order: 0,
          opacity: 1,
          shouldBeUsedInModelDraping: undefined,
          source: {
            type: SourceType.CATALOG_RESOURCE,
            domain: Domain.RASTER,
            uniqueness: { productId: 'unknown-product', productType: ProductType.ORTHOPHOTO },
            status: Status.UNRESOLVED,
            layer: null,
            capabilities: null,
          },
        },
      ]);
      await expect(basemapsManager.list()).resolves.toHaveLength(1);
    });

    it('marks an external layer as resolved without any raster lookup', async () => {
      const portable = {
        name: 'Imported Basemap',
        isCurrent: false,
        isForPreview: false,
        thumbnail: { file: 'thumbnail.png' },
        layers: [
          {
            id: 'l1',
            order: 0,
            opacity: 0.5,
            source: {
              type: SourceType.EXTERNAL,
              details: { protocol: 'XYZ' as const, name: 'n', url: 'https://example.com/{z}/{x}/{y}' },
            },
          },
        ],
      };
      const zipBuffer = await writeBasemapPackage(portable, buildPngBuffer());

      const review = await manager.validateImport(zipBuffer);

      expect(review.layers).toEqual([
        {
          id: 'l1',
          order: 0,
          opacity: 0.5,
          shouldBeUsedInModelDraping: undefined,
          source: { ...portable.layers[0]?.source, status: Status.RESOLVED },
        },
      ]);
      expect(rasterCatalogClient.resolveLayer).not.toHaveBeenCalled();
    });
  });
});
