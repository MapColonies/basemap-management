import { jsLogger } from '@map-colonies/js-logger';
import { describe, beforeEach, it, expect, vi } from 'vitest';
import type { CapabilityWMTS } from '@map-colonies/wmts-client';
import { Domain, ProductType } from '@map-colonies/types';
import { SourceType } from '@map-colonies/app-shared';
import { UpstreamServiceError } from '@common/errors';
import { CatalogResourceResolver } from '@src/basemaps/models/catalogResourceResolver';
import type { LayerRasterRecord } from '@src/basemaps/models/catalogTypes';
import { Status, type BasemapLayerInput, type BasemapLayerSourceOutput, type CatalogResourceLayerSource } from '@src/basemaps/models/types';
import type { IRasterCatalogClient } from '@src/clients/rasterCatalog/rasterCatalogClient';
import type { IMapServerCapabilitiesClient } from '@src/clients/mapServer/mapServerCapabilitiesClient';

const LINK_NAME = '12345-Orthophoto';
const RECORD: LayerRasterRecord = {
  id: 'record-1',
  productId: '12345',
  productType: ProductType.ORTHOPHOTO,
  links: [
    { protocol: 'WMS', name: 'wms-name', url: 'https://mapproxy/wms' },
    { protocol: 'WMTS', name: LINK_NAME, url: 'https://mapproxy/wmts' },
  ],
};
const CAPABILITY: CapabilityWMTS = {
  id: LINK_NAME,
  style: [{ value: 'default', isDefault: 'true' }],
  format: ['image/jpeg'],
  tileMatrixSet: [{ tileMatrixSetID: 'WorldCRS84', tileMatrixLabels: ['0', '1'] }],
  url: [{ format: 'image/jpeg', resourceType: 'tile', template: 'https://mapproxy/wmts/{TileMatrix}/{TileCol}/{TileRow}.jpeg' }],
};
const CATALOG_SOURCE: CatalogResourceLayerSource = {
  type: SourceType.CATALOG_RESOURCE,
  domain: Domain.RASTER,
  uniqueness: { productId: '12345', productType: ProductType.ORTHOPHOTO },
};
const UNRESOLVED = {
  type: SourceType.CATALOG_RESOURCE,
  domain: Domain.RASTER,
  uniqueness: CATALOG_SOURCE.uniqueness,
  status: Status.UNRESOLVED,
  layer: null,
  capabilities: null,
};

type ResolveLayers = IRasterCatalogClient['resolveLayers'];
type Lookup = Awaited<ReturnType<ResolveLayers>>[number];

const FOUND: Lookup = { status: 'fulfilled', value: RECORD };
const NOT_FOUND: Lookup = { status: 'fulfilled', value: null };
const FAILED: Lookup = { status: 'rejected', reason: new Error('Raster PyCSW request failed') };
const EXTERNAL_SOURCE: BasemapLayerInput['source'] = {
  type: SourceType.EXTERNAL,
  details: { protocol: 'WMTS', name: 'n', url: 'https://example.com', extras: { layer: 'ortho' } },
};

function layerOf(source: BasemapLayerInput['source'], id = 'layer-1'): BasemapLayerInput {
  return { id, order: 0, opacity: 1, source };
}

describe('CatalogResourceResolver', () => {
  let rasterCatalogClient: { resolveLayers: ReturnType<typeof vi.fn<ResolveLayers>> };
  let mapServerClient: { getCapabilities: ReturnType<typeof vi.fn<IMapServerCapabilitiesClient['getCapabilities']>> };
  let resolver: CatalogResourceResolver;

  beforeEach(async () => {
    rasterCatalogClient = { resolveLayers: vi.fn<ResolveLayers>(async (uniqueness) => Promise.resolve(uniqueness.map(() => FOUND))) };
    mapServerClient = { getCapabilities: vi.fn<IMapServerCapabilitiesClient['getCapabilities']>().mockResolvedValue([CAPABILITY]) };
    resolver = new CatalogResourceResolver(rasterCatalogClient, mapServerClient, await jsLogger({ enabled: false }));
  });

  async function resolveSource(source: BasemapLayerInput['source'], options?: { strict?: boolean }): Promise<BasemapLayerSourceOutput | undefined> {
    const [layer] = await resolver.resolveLayers([layerOf(source)], options);
    return layer?.source;
  }

  it('should resolve a catalog resource into its record and the capability matching its WMTS link name, keeping its reference', async () => {
    await expect(resolveSource(CATALOG_SOURCE)).resolves.toEqual({
      type: SourceType.CATALOG_RESOURCE,
      domain: Domain.RASTER,
      uniqueness: CATALOG_SOURCE.uniqueness,
      status: Status.RESOLVED,
      layer: RECORD,
      capabilities: CAPABILITY,
    });
    expect(rasterCatalogClient.resolveLayers).toHaveBeenCalledWith([CATALOG_SOURCE.uniqueness]);
  });

  it('should return UNRESOLVED (keeping the original uniqueness) when the record is not found, without fetching capabilities', async () => {
    rasterCatalogClient.resolveLayers.mockResolvedValue([NOT_FOUND]);

    await expect(resolveSource(CATALOG_SOURCE)).resolves.toEqual(UNRESOLVED);
    expect(mapServerClient.getCapabilities).not.toHaveBeenCalled();
  });

  it('should return UNRESOLVED (never fails the request) when the lookup fails, e.g. PyCSW unreachable', async () => {
    rasterCatalogClient.resolveLayers.mockResolvedValue([FAILED]);

    await expect(resolveSource(CATALOG_SOURCE)).resolves.toEqual(UNRESOLVED);
  });

  describe('strict: true (used by write-path validation)', () => {
    it('should still resolve a valid catalog resource the same way as by default', async () => {
      await expect(resolveSource(CATALOG_SOURCE, { strict: true })).resolves.toEqual({
        type: SourceType.CATALOG_RESOURCE,
        domain: Domain.RASTER,
        uniqueness: CATALOG_SOURCE.uniqueness,
        status: Status.RESOLVED,
        layer: RECORD,
        capabilities: CAPABILITY,
      });
    });

    it('should reject with 400, naming only the missing layers, without asking MapProxy', async () => {
      rasterCatalogClient.resolveLayers.mockResolvedValue([FOUND, NOT_FOUND, NOT_FOUND]);
      mapServerClient.getCapabilities.mockRejectedValue(new UpstreamServiceError('MapProxy is down'));
      const layers = [
        layerOf(CATALOG_SOURCE, 'found'),
        layerOf({ ...CATALOG_SOURCE }, 'missing-1'),
        layerOf(EXTERNAL_SOURCE, 'external'),
        layerOf({ ...CATALOG_SOURCE }, 'missing-2'),
      ];

      await expect(resolver.resolveLayers(layers, { strict: true })).rejects.toMatchObject({
        statusCode: 400,
        message:
          'The following catalog resource layers do not exist in the raster catalog: layer "missing-1" (productId "12345", productType "Orthophoto"); layer "missing-2" (productId "12345", productType "Orthophoto")',
      });
      expect(mapServerClient.getCapabilities).not.toHaveBeenCalled();
    });

    it('should reject (does not fold into UNRESOLVED) when the lookup itself fails', async () => {
      rasterCatalogClient.resolveLayers.mockResolvedValue([FAILED]);

      await expect(resolveSource(CATALOG_SOURCE, { strict: true })).rejects.toThrow('Raster PyCSW request failed');
    });

    it('should reject with 502, giving the reason and the catalog layers only, when MapProxy fails', async () => {
      const failure = new UpstreamServiceError('MapProxy capabilities request timed out after 8000 ms');
      mapServerClient.getCapabilities.mockRejectedValue(failure);

      await expect(
        resolver.resolveLayers([layerOf(CATALOG_SOURCE, 'catalog'), layerOf(EXTERNAL_SOURCE, 'external')], { strict: true })
      ).rejects.toMatchObject({
        statusCode: 502,
        expose: true,
        cause: failure,
        message:
          'MapProxy capabilities request timed out after 8000 ms. The following catalog resource layers could not be verified: layer "catalog" (productId "12345", productType "Orthophoto")',
      });
    });

    it.each<[string, Lookup, CapabilityWMTS[]]>([
      ['MapProxy has no matching layer', FOUND, [{ ...CAPABILITY, id: 'some-other-layer' }]],
      ['the record has no WMTS link', { status: 'fulfilled', value: { ...RECORD, links: [] } }, [CAPABILITY]],
    ])('should reject with 400, without blaming the raster catalog, when %s', async (_case, lookup, capabilities) => {
      rasterCatalogClient.resolveLayers.mockResolvedValue([lookup]);
      mapServerClient.getCapabilities.mockResolvedValue(capabilities);

      await expect(resolveSource(CATALOG_SOURCE, { strict: true })).rejects.toMatchObject({
        statusCode: 400,
        message:
          'The following catalog resource layers have no matching WMTS layer in MapProxy: layer "layer-1" (productId "12345", productType "Orthophoto")',
      });
    });
  });

  it('should return UNRESOLVED when the record has no WMTS link', async () => {
    rasterCatalogClient.resolveLayers.mockResolvedValue([
      { status: 'fulfilled', value: { ...RECORD, links: [{ protocol: 'WMS', name: 'x', url: 'u' }] } },
    ]);

    await expect(resolveSource(CATALOG_SOURCE)).resolves.toEqual(UNRESOLVED);
  });

  it('should return UNRESOLVED when no MapProxy capability matches - never a resolved source without capabilities', async () => {
    mapServerClient.getCapabilities.mockResolvedValue([{ id: 'some-other-layer' } as CapabilityWMTS]);

    await expect(resolveSource(CATALOG_SOURCE)).resolves.toEqual(UNRESOLVED);
  });

  it('should return UNRESOLVED when MapProxy is unreachable', async () => {
    mapServerClient.getCapabilities.mockRejectedValue(new Error('ECONNREFUSED'));

    await expect(resolveSource(CATALOG_SOURCE)).resolves.toEqual(UNRESOLVED);
  });

  it('should resolve all layers with one catalog call and one capabilities request, in their original order', async () => {
    rasterCatalogClient.resolveLayers.mockResolvedValue([FOUND, FAILED, NOT_FOUND, FOUND]);

    const layers = await resolver.resolveLayers([
      layerOf(CATALOG_SOURCE, 'found'),
      layerOf(EXTERNAL_SOURCE, 'external'),
      layerOf({ ...CATALOG_SOURCE }, 'failed'),
      layerOf({ ...CATALOG_SOURCE }, 'missing'),
      layerOf({ ...CATALOG_SOURCE }, 'found-again'),
    ]);

    expect(layers.map(({ id, source }) => [id, source.status])).toEqual([
      ['found', Status.RESOLVED],
      ['external', Status.RESOLVED],
      ['failed', Status.UNRESOLVED],
      ['missing', Status.UNRESOLVED],
      ['found-again', Status.RESOLVED],
    ]);
    expect(rasterCatalogClient.resolveLayers).toHaveBeenCalledTimes(1);
    expect(mapServerClient.getCapabilities).toHaveBeenCalledTimes(1);
  });

  it('should reject the whole operation when strict and only one of several lookups failed', async () => {
    rasterCatalogClient.resolveLayers.mockResolvedValue([FOUND, FAILED]);

    await expect(resolver.resolveLayers([layerOf(CATALOG_SOURCE), layerOf({ ...CATALOG_SOURCE })], { strict: true })).rejects.toThrow(
      'Raster PyCSW request failed'
    );
    expect(mapServerClient.getCapabilities).not.toHaveBeenCalled();
  });

  it('should return an external source as RESOLVED with its details unchanged, without any catalog identity or MapProxy lookup', async () => {
    await expect(resolveSource(EXTERNAL_SOURCE, { strict: true })).resolves.toEqual({ ...EXTERNAL_SOURCE, status: Status.RESOLVED });
    expect(rasterCatalogClient.resolveLayers).toHaveBeenCalledWith([]);
    expect(mapServerClient.getCapabilities).not.toHaveBeenCalled();
  });

  it('should fail loudly on a persisted source of an unknown (e.g. legacy RASTER_RESOURCE) type instead of mislabelling it', async () => {
    const legacy = { type: 'RASTER_RESOURCE', productId: '12345', productType: ProductType.ORTHOPHOTO } as unknown as CatalogResourceLayerSource;

    await expect(resolveSource(legacy)).rejects.toThrow(/unsupported type "RASTER_RESOURCE"/);
  });
});
