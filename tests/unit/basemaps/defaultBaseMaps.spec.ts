import { describe, it, expect } from 'vitest';
import { PersistedBasemapSchema } from '@map-colonies/app-shared';
import { validateBasemapWriteInput } from '@src/basemaps/models/basemapValidation';
import { findCollectionConflicts } from '@src/basemaps/models/basemapInvariants';
import { DEFAULT_CATALOG_PRODUCT, DEFAULT_BASE_MAPS } from '@tests/fixtures/defaultBaseMaps';

describe('default BASE_MAPS fixture (config/default.json)', () => {
  it.each(DEFAULT_BASE_MAPS.map((basemap) => [basemap.id, basemap] as const))(
    'persisted basemap %s satisfies the persisted schema and the write-time business rules',
    (_id, basemap) => {
      expect(PersistedBasemapSchema.safeParse(basemap).success).toBe(true);

      const { id, ...writeInput } = basemap;

      expect(id.length).toBeGreaterThan(0);
      expect(() => validateBasemapWriteInput(writeInput)).not.toThrow();
    }
  );

  it('has unique basemap ids and a single owner per role', () => {
    expect(findCollectionConflicts(DEFAULT_BASE_MAPS)).toEqual([]);
  });

  it('references the default catalog product from at least one layer, and includes an unknown product to exercise UNRESOLVED', () => {
    const productIds = DEFAULT_BASE_MAPS.flatMap((basemap) =>
      basemap.layers.flatMap(({ source }) => (source.type === 'CATALOG_RESOURCE' ? [source.uniqueness.productId] : []))
    );

    expect(productIds).toContain(DEFAULT_CATALOG_PRODUCT.productId);
    expect(productIds.some((productId) => productId !== DEFAULT_CATALOG_PRODUCT.productId)).toBe(true);
  });

  const externalDetails = DEFAULT_BASE_MAPS.flatMap((basemap) =>
    basemap.layers.flatMap(({ id, source }) => (source.type === 'EXTERNAL' ? [[id, source.details] as const] : []))
  );

  it.each(externalDetails)('should give external layer %s an absolute https service url and no non-Cesium option names in extras', (_id, details) => {
    expect(new URL(details.url).protocol).toBe('https:');
    expect(Object.keys(details.extras ?? {}).filter((key) => ['attribution', 'matrixSet', 'url'].includes(key))).toEqual([]);
  });

  it.each(externalDetails.filter(([, details]) => details.protocol === 'WMTS'))(
    'should give WMTS layer %s every option Cesium requires besides the url',
    (_id, details) => {
      const { layer, style, tileMatrixSetID } = details.extras ?? {};

      expect([layer, style, tileMatrixSetID].map((value) => typeof value)).toEqual(['string', 'string', 'string']);
    }
  );

  it.each(externalDetails.filter(([, details]) => details.protocol === 'XYZ'))(
    'should give XYZ layer %s a {z}/{x}/{y} url template',
    (_id, details) => {
      expect(details.url).toMatch(/\{z\}.*\{[xy]\}.*\{[xy]\}/);
    }
  );

  it('should cover both external imagery protocols', () => {
    expect(new Set(externalDetails.map(([, details]) => details.protocol))).toEqual(new Set(['XYZ', 'WMTS']));
  });
});
