import { describe, it, expect, vi } from 'vitest';
import type { Logger } from '@map-colonies/js-logger';
import { Domain, ProductType } from '@map-colonies/types';
import { SourceType } from '@map-colonies/app-shared';
import { splitPersistedBasemaps } from '@src/basemaps/models/persistedBasemapValidation';
import type { PersistedBasemap } from '@src/basemaps/models/types';

function validEntry(id: string): PersistedBasemap {
  return {
    id,
    name: `Basemap ${id}`,
    thumbnail: { url: 'https://example.com/thumb.png' },
    isCurrent: false,
    isForPreview: false,
    layers: [
      {
        id: 'layer-1',
        order: 0,
        opacity: 1,
        source: { type: SourceType.CATALOG_RESOURCE, domain: Domain.RASTER, uniqueness: { productId: '1', productType: ProductType.ORTHOPHOTO } },
      },
    ],
  };
}

function fakeLogger(): Logger {
  return { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn(), fatal: vi.fn(), trace: vi.fn() } as unknown as Logger;
}

describe('splitPersistedBasemaps', () => {
  it('should keep every entry valid, in order', () => {
    const raw = [validEntry('a'), validEntry('b')];

    const { valid, invalidRaw, invalidIds } = splitPersistedBasemaps(raw, fakeLogger());

    expect(valid.map((basemap) => basemap.id)).toEqual(['a', 'b']);
    expect(invalidRaw).toHaveLength(0);
    expect(invalidIds.size).toBe(0);
  });

  it('should drop an entry with a structurally invalid field from `valid`, keep it in `invalidRaw`, and log its id', () => {
    const bad = { ...validEntry('bad-id'), name: 123 };
    const raw = [validEntry('good'), bad];
    const logger = fakeLogger();

    const { valid, invalidRaw, invalidIds } = splitPersistedBasemaps(raw, logger);

    expect(valid.map((basemap) => basemap.id)).toEqual(['good']);
    expect(invalidRaw).toEqual([bad]);
    expect(invalidIds.has('bad-id')).toBe(true);
    expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({ msg: 'skipping invalid persisted basemap entry', basemapId: 'bad-id' }));

    const [[loggedArg]] = vi.mocked(logger.warn).mock.calls as [[{ issues: unknown[] }]];

    expect(Array.isArray(loggedArg.issues)).toBe(true);
  });

  it.each([
    ['ids', { id: 'layer-1', order: 1 }],
    ['orders', { id: 'layer-2', order: 0 }],
  ])('should treat a stored basemap with duplicate layer %s as invalid and log the conflict', (_name, layerKey) => {
    const entry = validEntry('dup-layers');
    entry.layers = [entry.layers[0]!, { ...entry.layers[0]!, ...layerKey }];
    const logger = fakeLogger();

    const { valid, invalidRaw, invalidIds } = splitPersistedBasemaps([validEntry('good'), entry], logger);

    expect(valid.map((basemap) => basemap.id)).toEqual(['good']);
    expect(invalidRaw).toEqual([entry]);
    expect(invalidIds.has('dup-layers')).toBe(true);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ basemapId: 'dup-layers', issues: [expect.stringMatching(/^duplicate layer (id|order)/)] })
    );
  });

  it('should accept the same layer ids and orders in different basemaps', () => {
    const { valid } = splitPersistedBasemaps([validEntry('a'), validEntry('b')], fakeLogger());

    expect(valid).toHaveLength(2);
  });

  it('should still log a resolvable index placeholder when even the id cannot be read', () => {
    const bad = { not: 'a basemap at all' };
    const logger = fakeLogger();

    const { valid, invalidRaw, invalidIds } = splitPersistedBasemaps([bad], logger);

    expect(valid).toHaveLength(0);
    expect(invalidRaw).toEqual([bad]);
    expect(invalidIds.size).toBe(0);
    expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({ basemapId: '<unresolvable, array index 0>' }));
  });

  it('should drop a legacy persisted entry with a null/missing uniqueness (productId/productType are now required) instead of crashing', () => {
    const legacy = validEntry('legacy');
    legacy.layers = [
      {
        ...legacy.layers[0]!,
        source: {
          type: SourceType.CATALOG_RESOURCE,
          domain: Domain.RASTER,
          uniqueness: { productId: null, productType: null },
        } as unknown as PersistedBasemap['layers'][number]['source'],
      },
    ];
    const logger = fakeLogger();

    const { valid, invalidRaw, invalidIds } = splitPersistedBasemaps([validEntry('good'), legacy], logger);

    expect(valid.map((basemap) => basemap.id)).toEqual(['good']);
    expect(invalidRaw).toEqual([legacy]);
    expect(invalidIds.has('legacy')).toBe(true);
    expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({ msg: 'skipping invalid persisted basemap entry', basemapId: 'legacy' }));
  });

  it('should preserve multiple invalid entries independently, each logged once', () => {
    const badOne = { id: 'bad-one' };
    const badTwo = { id: 'bad-two' };
    const logger = fakeLogger();

    const { valid, invalidRaw, invalidIds } = splitPersistedBasemaps([validEntry('ok'), badOne, badTwo], logger);

    expect(valid.map((basemap) => basemap.id)).toEqual(['ok']);
    expect(invalidRaw).toEqual([badOne, badTwo]);
    expect(invalidIds).toEqual(new Set(['bad-one', 'bad-two']));
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });
});
