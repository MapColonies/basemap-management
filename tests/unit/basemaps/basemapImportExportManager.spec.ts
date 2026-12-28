import { jsLogger, type Logger } from '@map-colonies/js-logger';
import { describe, beforeEach, it, expect, vi } from 'vitest';
import { Domain, ProductType } from '@map-colonies/types';
import { SourceType } from '@map-colonies/app-shared';
import { Status } from '@src/basemaps/models/types';
import { CatalogResourceResolver } from '@src/basemaps/models/catalogResourceResolver';
import { BasemapImportExportManager, type BasemapExportPackage } from '@src/basemaps/models/basemapImportExportManager';
import { BASEMAP_NOT_FOUND_MESSAGE, BasemapsManager } from '@src/basemaps/models/basemapsManager';
import { writeBasemapPackage } from '@src/basemaps/packaging/basemapPackageWriter';
import { InMemoryConfigServerClient } from '@src/clients/configServer/inMemoryConfigServerClient';
import type { IRasterCatalogClient } from '@src/clients/rasterCatalog/rasterCatalogClient';
import type { IMapServerCapabilitiesClient } from '@src/clients/mapServer/mapServerCapabilitiesClient';
import { readBasemapPackage } from '@src/basemaps/packaging/basemapPackageReader';
import { buildImageBuffer } from '@tests/helpers/imageBuffers';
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
  let resolver: CatalogResourceResolver;
  let existingBasemap: Basemap;

  beforeEach(async () => {
    const logger = await jsLogger({ enabled: false });
    rasterCatalogClient = {
      resolveLayers: vi.fn<IRasterCatalogClient['resolveLayers']>(async (uniqueness) =>
        Promise.allSettled(uniqueness.map(async ({ productId }) => Promise.resolve(productId === KNOWN_PRODUCT_ID ? RESOLVED_LAYER : null)))
      ),
    };
    const mapServerClient: IMapServerCapabilitiesClient = { getCapabilities: async () => Promise.resolve([CAPABILITY]) };
    resolver = new CatalogResourceResolver(rasterCatalogClient, mapServerClient, logger);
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
    vi.mocked(rasterCatalogClient.resolveLayers).mockClear();
  });

  describe('#exportBasemap', () => {
    it('should write the persisted catalog layer through in its canonical input form - no identity translation needed', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Promise.resolve(new Response(buildImageBuffer(), { status: 200, headers: { 'content-type': 'image/png' } })))
      );

      const { archive } = await manager.exportBasemap(existingBasemap.id);
      const jsZip = (await import('jszip')).default;
      const zip = await jsZip.loadAsync(archive);
      const manifest = JSON.parse(await zip.file('basemap.json')!.async('string')) as { layers: { source: unknown }[] };

      expect(manifest.layers[0]?.source).toEqual({ type: SourceType.CATALOG_RESOURCE, domain: Domain.RASTER, uniqueness: KNOWN_UNIQUENESS });
      expect(rasterCatalogClient.resolveLayers).not.toHaveBeenCalled();

      vi.unstubAllGlobals();
    });

    it('should name the package after the basemap, not after its derived id', async () => {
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
        vi.fn(async () => Promise.resolve(new Response(buildImageBuffer(), { status: 200, headers: { 'content-type': 'image/png' } })))
      );

      const { fileName } = await manager.exportBasemap(basemap.id);

      expect(fileName).toBe('מפת בסיס עולמית.zip');

      vi.unstubAllGlobals();
    });

    it('should pass an external layer through unchanged', async () => {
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
        vi.fn(async () => Promise.resolve(new Response(buildImageBuffer(), { status: 200, headers: { 'content-type': 'image/png' } })))
      );

      const { archive } = await manager.exportBasemap(basemap.id);

      expect(archive.length).toBeGreaterThan(0);

      vi.unstubAllGlobals();
    });

    it.each([
      ['a matching content-type header', { 'content-type': 'image/png' }, 'thumbnail.png'],
      ['a content-type header carrying extra parameters', { 'content-type': 'image/png; charset=binary' }, 'thumbnail.png'],
      ['a content-type header with unusual casing', { 'content-type': 'IMAGE/PNG' }, 'thumbnail.png'],
      ['a JPEG content-type header', { 'content-type': 'image/jpeg' }, 'thumbnail.jpeg'],
      ['a GIF content-type header', { 'content-type': 'image/gif' }, 'thumbnail.gif'],
      ['a content-type header of an image type mime-db does not list', { 'content-type': 'image/x-made-up' }, 'thumbnail.x-made-up'],
      // data-service answers application/octet-stream for everything it hosts, so the stored URL names the format.
      ['the generic content-type data-service answers with', { 'content-type': 'application/octet-stream' }, 'thumbnail.png'],
      ['no content-type header at all', {}, 'thumbnail.png'],
      ['a content-type header that is not an image type', { 'content-type': 'text/html' }, 'thumbnail.png'],
    ])('should pack the thumbnail in its own format when the response has %s', async (_label, headers, expectedFile) => {
      const thumbnail = buildImageBuffer();
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Promise.resolve(new Response(thumbnail, { status: 200, headers })))
      );

      const { manifest, entryNames } = await readExportedPackage(await manager.exportBasemap(existingBasemap.id));

      expect(manifest.thumbnail).toEqual({ file: expectedFile });
      expect(entryNames).toContain(expectedFile);

      vi.unstubAllGlobals();
    });

    it('should write no thumbnail width/height into the manifest', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Promise.resolve(new Response(buildImageBuffer(), { status: 200, headers: { 'content-type': 'image/png' } })))
      );

      const { manifest } = await readExportedPackage(await manager.exportBasemap(existingBasemap.id));

      expect(manifest.thumbnail).not.toHaveProperty('width');
      expect(manifest.thumbnail).not.toHaveProperty('height');

      vi.unstubAllGlobals();
    });

    it('should pack the fetched bytes unchanged, converting nothing', async () => {
      const thumbnail = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x11, 0x22, 0x33]);
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Promise.resolve(new Response(thumbnail, { status: 200, headers: { 'content-type': 'image/jpeg' } })))
      );

      const { archive } = await manager.exportBasemap(existingBasemap.id);
      const reparsed = await readBasemapPackage(archive);

      expect(reparsed.thumbnail).toEqual({ mimeType: 'image/jpeg', buffer: thumbnail });

      vi.unstubAllGlobals();
    });

    it.each([
      ['an SVG, whose rendering would run the script it may carry', 'image/svg+xml', 'https://example.com/thumb.svg'],
      ['neither an image content-type nor an image file extension', 'text/html', 'https://example.com/thumb'],
      ['an extension that is not an image one', 'application/octet-stream', 'https://example.com/thumb.bin'],
    ])('should throw UpstreamServiceError when the thumbnail is described as %s', async (_label, contentType, thumbnailUrl) => {
      const basemap = await basemapsManager.create({
        name: 'Undescribable thumbnail',
        thumbnail: { url: thumbnailUrl },
        isCurrent: false,
        isForPreview: false,
        layers: [
          {
            id: 'layer-1',
            order: 0,
            opacity: 1,
            source: { type: SourceType.EXTERNAL, details: { protocol: 'XYZ', name: 'n', url: 'https://example.com/undescribable/{z}/{x}/{y}' } },
          },
        ],
      });
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Promise.resolve(new Response(buildImageBuffer(), { status: 200, headers: { 'content-type': contentType } })))
      );

      await expect(manager.exportBasemap(basemap.id)).rejects.toMatchObject({
        statusCode: 502,
        message: 'Cannot tell the image format of the thumbnail of basemap "Undescribable thumbnail"',
      });

      vi.unstubAllGlobals();
    });

    it.each([
      ['PNG', 'image/png', 'thumbnail.png'],
      ['WebP', 'image/webp', 'thumbnail.webp'],
      ['JPEG', 'image/jpeg', 'thumbnail.jpeg'],
      ['GIF', 'image/gif', 'thumbnail.gif'],
    ])('should export a %s basemap into a package this service can read back', async (_label, expectedMimeType, expectedFile) => {
      const thumbnail = buildImageBuffer();
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Promise.resolve(new Response(thumbnail, { status: 200, headers: { 'content-type': expectedMimeType } })))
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

    it('should round-trip an exported package back through validateImport, producing a correctly typed thumbnail data URL', async () => {
      const thumbnail = buildImageBuffer();
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Promise.resolve(new Response(thumbnail, { status: 200, headers: { 'content-type': 'image/webp' } })))
      );

      const { archive } = await manager.exportBasemap(existingBasemap.id);
      const review = await manager.validateImport(archive);

      expect(review.name).toBe(existingBasemap.name);
      expect(review.thumbnail).toEqual({ url: `data:image/webp;base64,${thumbnail.toString('base64')}` });
      expect(review.layers).toEqual(existingBasemap.layers);

      vi.unstubAllGlobals();
    });

    it('should throw NotFoundError for an unknown basemap id, without the id in the message but with it in the log', async () => {
      const warn = vi.fn();
      const loggingManager = new BasemapImportExportManager(basemapsManager, resolver, { warn, info: vi.fn() } as unknown as Logger);

      await expect(loggingManager.exportBasemap('missing-id')).rejects.toMatchObject({ statusCode: 404, message: BASEMAP_NOT_FOUND_MESSAGE });
      expect(warn).toHaveBeenCalledWith(expect.objectContaining({ basemapId: 'missing-id' }));
    });

    it('should throw UpstreamServiceError naming the basemap when the thumbnail cannot be fetched (network failure), logging the id and cause', async () => {
      const warn = vi.fn();
      const loggingManager = new BasemapImportExportManager(basemapsManager, resolver, { warn, info: vi.fn() } as unknown as Logger);
      const cause = new Error('ECONNREFUSED');
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Promise.reject(cause))
      );

      await expect(loggingManager.exportBasemap(existingBasemap.id)).rejects.toMatchObject({
        statusCode: 502,
        message: 'Failed to retrieve the thumbnail of basemap "Existing Current"',
      });
      expect(warn).toHaveBeenCalledWith(expect.objectContaining({ basemapId: existingBasemap.id, err: cause }));

      vi.unstubAllGlobals();
    });

    it('should throw UpstreamServiceError naming the basemap when the thumbnail fetch returns a non-ok status, logging the id and status', async () => {
      const warn = vi.fn();
      const loggingManager = new BasemapImportExportManager(basemapsManager, resolver, { warn, info: vi.fn() } as unknown as Logger);
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Promise.resolve(new Response(null, { status: 404 })))
      );

      await expect(loggingManager.exportBasemap(existingBasemap.id)).rejects.toMatchObject({
        statusCode: 502,
        message: 'Failed to retrieve the thumbnail of basemap "Existing Current"',
      });
      expect(warn).toHaveBeenCalledWith(expect.objectContaining({ basemapId: existingBasemap.id, status: 404 }));

      vi.unstubAllGlobals();
    });

    it('should log the start and the completion of an export with the basemap id and name', async () => {
      const info = vi.fn();
      const loggingManager = new BasemapImportExportManager(basemapsManager, resolver, { warn: vi.fn(), info } as unknown as Logger);
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Promise.resolve(new Response(buildImageBuffer(), { status: 200, headers: { 'content-type': 'image/png' } })))
      );

      await loggingManager.exportBasemap(existingBasemap.id);

      expect(info).toHaveBeenCalledWith({ msg: 'Exporting basemap', basemapId: existingBasemap.id });
      expect(info).toHaveBeenCalledWith(
        expect.objectContaining({ msg: 'Basemap exported', basemapId: existingBasemap.id, name: 'Existing Current' })
      );

      vi.unstubAllGlobals();
    });
  });

  describe('#validateImport', () => {
    it('should resolve a CATALOG_RESOURCE layer that exists in this environment and report no role conflict when isCurrent is false', async () => {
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
      const zipBuffer = await writeBasemapPackage(portable, buildImageBuffer());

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

    it('should report an unresolved layer when the catalog resource is not found in this environment, without persisting anything', async () => {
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
      const zipBuffer = await writeBasemapPackage(portable, buildImageBuffer());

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

    it('should mark an external layer as resolved without any raster lookup', async () => {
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
      const zipBuffer = await writeBasemapPackage(portable, buildImageBuffer());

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
      expect(rasterCatalogClient.resolveLayers).toHaveBeenCalledExactlyOnceWith([]);
    });
  });
});
