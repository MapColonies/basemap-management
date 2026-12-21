import { jsLogger } from '@map-colonies/js-logger';
import { describe, beforeEach, it, expect, vi } from 'vitest';
import type { CapabilityWMTS } from '@map-colonies/wmts-client';
import { Domain, ProductType } from '@map-colonies/types';
import { SourceType } from '@map-colonies/app-shared';
import { CatalogResourceResolver } from '@src/basemaps/models/catalogResourceResolver';
import type { LayerRasterRecord } from '@src/basemaps/models/catalogTypes';
import { Status, type CatalogResourceLayerSource } from '@src/basemaps/models/types';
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

describe('CatalogResourceResolver', () => {
  let rasterCatalogClient: { resolveLayer: ReturnType<typeof vi.fn<IRasterCatalogClient['resolveLayer']>> };
  let mapServerClient: { getCapabilities: ReturnType<typeof vi.fn<IMapServerCapabilitiesClient['getCapabilities']>> };
  let resolver: CatalogResourceResolver;

  beforeEach(async () => {
    rasterCatalogClient = { resolveLayer: vi.fn<IRasterCatalogClient['resolveLayer']>().mockResolvedValue(RECORD) };
    mapServerClient = { getCapabilities: vi.fn<IMapServerCapabilitiesClient['getCapabilities']>().mockResolvedValue([CAPABILITY]) };
    resolver = new CatalogResourceResolver(rasterCatalogClient, mapServerClient, await jsLogger({ enabled: false }));
  });

  it('should resolve a catalog resource into its record and the capability matching its WMTS link name, keeping its reference', async () => {
    await expect(resolver.createScope()(CATALOG_SOURCE)).resolves.toEqual({
      type: SourceType.CATALOG_RESOURCE,
      domain: Domain.RASTER,
      uniqueness: CATALOG_SOURCE.uniqueness,
      status: Status.RESOLVED,
      layer: RECORD,
      capabilities: CAPABILITY,
    });
    expect(rasterCatalogClient.resolveLayer).toHaveBeenCalledWith(Domain.RASTER, CATALOG_SOURCE.uniqueness);
  });

  it('should return UNRESOLVED (keeping the original uniqueness) when the record is not found, without fetching capabilities', async () => {
    rasterCatalogClient.resolveLayer.mockResolvedValue(null);

    await expect(resolver.createScope()(CATALOG_SOURCE)).resolves.toEqual(UNRESOLVED);
    expect(mapServerClient.getCapabilities).not.toHaveBeenCalled();
  });

  it('should return UNRESOLVED (never fails the request) when the Raster Catalog client rejects, e.g. PyCSW unreachable', async () => {
    rasterCatalogClient.resolveLayer.mockRejectedValue(new Error('Raster PyCSW request failed'));

    await expect(resolver.createScope()(CATALOG_SOURCE)).resolves.toEqual(UNRESOLVED);
  });

  describe('strict: true (used by write-path validation)', () => {
    it('should still resolve a valid catalog resource the same way as the default scope', async () => {
      await expect(resolver.createScope({ strict: true })(CATALOG_SOURCE)).resolves.toEqual({
        type: SourceType.CATALOG_RESOURCE,
        domain: Domain.RASTER,
        uniqueness: CATALOG_SOURCE.uniqueness,
        status: Status.RESOLVED,
        layer: RECORD,
        capabilities: CAPABILITY,
      });
    });

    it('should still return UNRESOLVED (rather than rejecting) when the record is simply not found', async () => {
      rasterCatalogClient.resolveLayer.mockResolvedValue(null);

      await expect(resolver.createScope({ strict: true })(CATALOG_SOURCE)).resolves.toEqual(UNRESOLVED);
    });

    it('should reject (does not fold into UNRESOLVED) when the Raster Catalog client itself fails', async () => {
      rasterCatalogClient.resolveLayer.mockRejectedValue(new Error('Raster PyCSW request failed'));

      await expect(resolver.createScope({ strict: true })(CATALOG_SOURCE)).rejects.toThrow('Raster PyCSW request failed');
    });

    it('should still return UNRESOLVED when MapProxy (not the Raster Catalog) is unreachable', async () => {
      mapServerClient.getCapabilities.mockRejectedValue(new Error('ECONNREFUSED'));

      await expect(resolver.createScope({ strict: true })(CATALOG_SOURCE)).resolves.toEqual(UNRESOLVED);
    });
  });

  it('should return UNRESOLVED when the record has no WMTS link', async () => {
    rasterCatalogClient.resolveLayer.mockResolvedValue({ ...RECORD, links: [{ protocol: 'WMS', name: 'x', url: 'u' }] });

    await expect(resolver.createScope()(CATALOG_SOURCE)).resolves.toEqual(UNRESOLVED);
  });

  it('should return UNRESOLVED when no MapProxy capability matches - never a resolved source without capabilities', async () => {
    mapServerClient.getCapabilities.mockResolvedValue([{ id: 'some-other-layer' } as CapabilityWMTS]);

    await expect(resolver.createScope()(CATALOG_SOURCE)).resolves.toEqual(UNRESOLVED);
  });

  it('should return UNRESOLVED when MapProxy is unreachable', async () => {
    mapServerClient.getCapabilities.mockRejectedValue(new Error('ECONNREFUSED'));

    await expect(resolver.createScope()(CATALOG_SOURCE)).resolves.toEqual(UNRESOLVED);
  });

  it('should fetch the capabilities document at most once per scope', async () => {
    const resolve = resolver.createScope();

    await Promise.all([resolve(CATALOG_SOURCE), resolve(CATALOG_SOURCE), resolve(CATALOG_SOURCE)]);

    expect(mapServerClient.getCapabilities).toHaveBeenCalledTimes(1);
  });

  it('should return an external source as RESOLVED with its details unchanged, without any catalog or MapProxy lookup', async () => {
    const external = {
      type: SourceType.EXTERNAL,
      details: { protocol: 'WMTS', name: 'n', url: 'https://example.com', layer: 'ortho' },
    };

    await expect(resolver.createScope()(external)).resolves.toEqual({
      type: SourceType.EXTERNAL,
      status: Status.RESOLVED,
      details: external.details,
    });
    expect(rasterCatalogClient.resolveLayer).not.toHaveBeenCalled();
    expect(mapServerClient.getCapabilities).not.toHaveBeenCalled();
  });

  it('should fail loudly on a persisted source of an unknown (e.g. legacy RASTER_RESOURCE) type instead of mislabelling it', async () => {
    const legacy = { type: 'RASTER_RESOURCE', productId: '12345', productType: ProductType.ORTHOPHOTO } as unknown as CatalogResourceLayerSource;

    await expect(resolver.createScope()(legacy)).rejects.toThrow(/unsupported type "RASTER_RESOURCE"/);
  });
});
