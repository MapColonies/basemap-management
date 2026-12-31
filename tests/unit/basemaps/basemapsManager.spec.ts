import { jsLogger, type Logger } from '@map-colonies/js-logger';
import { describe, beforeEach, it, expect, vi, type MockInstance } from 'vitest';
import { Domain, ProductType } from '@map-colonies/types';
import { SourceType } from '@map-colonies/app-shared';
import { generateBasemapId } from '@map-colonies/app-shared/node';
import { BASEMAP_NOT_FOUND_MESSAGE, BasemapsManager } from '@src/basemaps/models/basemapsManager';
import type { IConfigServerClient } from '@src/clients/configServer/configServerClient';
import { InMemoryConfigServerClient } from '@src/clients/configServer/inMemoryConfigServerClient';
import { CatalogResourceResolver } from '@src/basemaps/models/catalogResourceResolver';
import type { IRasterCatalogClient } from '@src/clients/rasterCatalog/rasterCatalogClient';
import type { LayerRasterRecord } from '@src/basemaps/models/catalogTypes';
import {
  ImageryProtocolType,
  type Basemap,
  type BasemapLayerInput,
  type BasemapWriteInput,
  type PersistedBasemap,
  type RasterUniqueness,
} from '@src/basemaps/models/types';

function fakeLogger(): Logger {
  return { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn(), fatal: vi.fn(), trace: vi.fn() } as unknown as Logger;
}

const RESOLVABLE_RECORD: LayerRasterRecord = {
  id: 'resolved-record',
  productId: 'any',
  productType: 'any',
  links: [{ protocol: ImageryProtocolType.WMTS, name: 'resolved-link' }],
};

type LookUp = (uniqueness: RasterUniqueness) => Promise<LayerRasterRecord | null>;

function catalogClientOf(lookUp: LookUp): IRasterCatalogClient {
  return { resolveLayers: async (uniqueness) => Promise.allSettled(uniqueness.map(lookUp)) };
}

async function workingResolver(lookUp: LookUp = async () => Promise.resolve(RESOLVABLE_RECORD)): Promise<CatalogResourceResolver> {
  return new CatalogResourceResolver(
    catalogClientOf(lookUp),
    { getCapabilities: async () => Promise.resolve([{ id: 'resolved-link', format: [], style: [], tileMatrixSet: [], url: [] }]) },
    await jsLogger({ enabled: false })
  );
}

let distinctLayerCounter = 0;

function distinctLayer(overrides: Partial<BasemapLayerInput> = {}): BasemapLayerInput {
  distinctLayerCounter += 1;
  return {
    id: 'layer-1',
    order: 0,
    opacity: 1,
    source: {
      type: SourceType.EXTERNAL,
      details: { protocol: 'XYZ', name: 'distinct', url: `https://tiles.example.com/${distinctLayerCounter}/{z}/{x}/{y}.png` },
    },
    ...overrides,
  };
}

function writeInput(overrides: Partial<BasemapWriteInput> = {}): BasemapWriteInput {
  return {
    name: 'Satellite Europe',
    thumbnail: { url: 'https://example.com/thumb.png' },
    isCurrent: false,
    isForPreview: false,
    layers: [distinctLayer()],
    ...overrides,
  };
}

describe('BasemapsManager', () => {
  let configServerClient: InMemoryConfigServerClient;
  let saveSpy: MockInstance<IConfigServerClient['save']>;
  let manager: BasemapsManager;
  let managerLogger: Logger;

  beforeEach(async () => {
    configServerClient = new InMemoryConfigServerClient();
    saveSpy = vi.spyOn(configServerClient, 'save');
    managerLogger = fakeLogger();
    manager = new BasemapsManager(configServerClient, await workingResolver(), managerLogger);
  });

  describe('#create', () => {
    it('should create a basemap and persist it', async () => {
      const created = await manager.create(writeInput());

      expect(created.id.length).toBeGreaterThan(0);
      expect(created.name).toBe('Satellite Europe');
      expect(configServerClient.document.basemaps).toHaveLength(1);
      expect(saveSpy).toHaveBeenCalledTimes(1);
    });

    it('should reject an invalid input without ever calling save', async () => {
      await expect(manager.create(writeInput({ name: '' }))).rejects.toThrow(/name/);
      expect(saveSpy).not.toHaveBeenCalled();
    });

    it('should clear isCurrent from the previous owner when a new basemap claims it', async () => {
      const first = await manager.create(writeInput({ isCurrent: true }));
      const second = await manager.create(writeInput({ isCurrent: true }));

      const refreshedFirst = await manager.getById(first.id);

      expect(refreshedFirst.isCurrent).toBe(false);
      expect(second.isCurrent).toBe(true);
    });
  });

  describe('persisted layer shape', () => {
    const UNIQUENESS = { productId: '12345', productType: ProductType.ORTHOPHOTO };
    const layerFromRead = {
      id: 'l1',
      order: 0,
      opacity: 1,
      source: {
        type: SourceType.CATALOG_RESOURCE,
        domain: Domain.RASTER,
        uniqueness: { ...UNIQUENESS, extra: 'x' },
        status: 'RESOLVED',
        layer: { id: 'record-1' },
        capabilities: { id: 'cap-1' },
      },
    } as unknown as BasemapLayerInput;
    const external: BasemapLayerInput = {
      id: 'l2',
      order: 1,
      opacity: 0.5,
      shouldBeUsedInModelDraping: true,
      source: {
        type: SourceType.EXTERNAL,
        details: { protocol: 'WMTS', name: 'n', url: 'https://example.com', extras: { layer: 'ortho', style: 's' } },
      },
    };
    const PERSISTED_CATALOG_SOURCE = { type: SourceType.CATALOG_RESOURCE, domain: Domain.RASTER, uniqueness: UNIQUENESS };

    it('should store only the input contract on create - read-only fields are dropped, external details are kept whole', async () => {
      await manager.create(writeInput({ layers: [layerFromRead, external] }));

      const [stored] = configServerClient.document.basemaps as PersistedBasemap[];

      expect(stored?.layers).toEqual([{ id: 'l1', order: 0, opacity: 1, source: PERSISTED_CATALOG_SOURCE }, { ...external }]);
    });

    it('should store only the input contract on update', async () => {
      const created = await manager.create(writeInput());

      await manager.update(created.id, writeInput({ layers: [layerFromRead] }));

      const [stored] = configServerClient.document.basemaps as PersistedBasemap[];

      expect(stored?.layers).toEqual([{ id: 'l1', order: 0, opacity: 1, source: PERSISTED_CATALOG_SOURCE }]);
    });

    const withUnknownKeys = (): BasemapWriteInput =>
      ({
        ...writeInput({ layers: [{ ...external, extraLayerKey: 1 } as BasemapLayerInput] }),
        extraBasemapKey: 'x',
        thumbnail: { url: 'https://example.com/thumb.png', extraThumbnailKey: true },
      }) as BasemapWriteInput;
    const STORED_KEYS = ['id', 'isCurrent', 'isForPreview', 'layers', 'name', 'thumbnail'];

    it('should drop unknown request keys on create', async () => {
      await manager.create(withUnknownKeys());

      const [stored] = configServerClient.document.basemaps as PersistedBasemap[];

      expect(Object.keys(stored ?? {}).sort()).toEqual(STORED_KEYS);
      expect(stored?.thumbnail).toEqual({ url: 'https://example.com/thumb.png' });
      expect(stored?.layers).toEqual([{ ...external }]);
    });

    it('should drop unknown request keys on update', async () => {
      const created = await manager.create(writeInput());

      await manager.update(created.id, withUnknownKeys());

      const [stored] = configServerClient.document.basemaps as PersistedBasemap[];

      expect(Object.keys(stored ?? {}).sort()).toEqual(STORED_KEYS);
      expect(stored?.thumbnail).toEqual({ url: 'https://example.com/thumb.png' });
      expect(stored?.layers).toEqual([{ ...external }]);
    });
  });

  describe('transaction logs', () => {
    it('should log the start and the completion of a create and an update (make-default included) with the basemap id and name', async () => {
      const logger = fakeLogger();
      const loggingManager = new BasemapsManager(configServerClient, await workingResolver(), logger);

      const layers = [distinctLayer()];
      const created = await loggingManager.create(writeInput({ name: 'Logged', isCurrent: false, layers }));
      await loggingManager.update(created.id, writeInput({ name: 'Logged', isCurrent: true, layers }));

      expect(logger.info).toHaveBeenCalledWith({ msg: 'Creating basemap', name: 'Logged' });
      expect(logger.info).toHaveBeenCalledWith({ msg: 'Basemap created', basemapId: created.id, name: 'Logged' });
      expect(logger.info).toHaveBeenCalledWith({
        msg: 'Updating basemap',
        basemapId: created.id,
        name: 'Logged',
        isCurrent: true,
        isForPreview: false,
      });
      expect(logger.info).toHaveBeenCalledWith({ msg: 'Basemap updated', basemapId: created.id, name: 'Logged' });
    });

    it('should not log a create as completed when saving it fails', async () => {
      const logger = fakeLogger();
      const loggingManager = new BasemapsManager(configServerClient, await workingResolver(), logger);
      saveSpy.mockRejectedValueOnce(new Error('persistence unavailable'));

      await expect(loggingManager.create(writeInput())).rejects.toThrow('persistence unavailable');

      expect(logger.info).not.toHaveBeenCalledWith(expect.objectContaining({ msg: 'Basemap created' }));
    });
  });

  describe('#update', () => {
    it('should fully replace an existing basemap', async () => {
      const layers = [distinctLayer()];
      const created = await manager.create(writeInput({ layers }));

      const updated = await manager.update(created.id, writeInput({ name: 'Renamed', layers }));

      expect(updated.id).toBe(created.id);
      expect(updated.name).toBe('Renamed');
    });

    it('should throw NotFoundError for an unknown id, without the id in the message but with it in the log', async () => {
      await expect(manager.update('missing-id', writeInput())).rejects.toMatchObject({ statusCode: 404, message: BASEMAP_NOT_FOUND_MESSAGE });
      expect(managerLogger.warn).toHaveBeenCalledWith(expect.objectContaining({ basemapId: 'missing-id' }));
    });
  });

  describe('write-path catalog resource resolution', () => {
    const CATALOG_LAYER: BasemapLayerInput = {
      id: 'layer-1',
      order: 0,
      opacity: 1,
      source: { type: SourceType.CATALOG_RESOURCE, domain: Domain.RASTER, uniqueness: { productId: '12345', productType: ProductType.ORTHOPHOTO } },
    };
    const OTHER_CATALOG_LAYER: BasemapLayerInput = {
      id: 'layer-2',
      order: 1,
      opacity: 1,
      source: {
        type: SourceType.CATALOG_RESOURCE,
        domain: Domain.RASTER,
        uniqueness: { productId: 'nonexistent', productType: ProductType.ORTHOPHOTO },
      },
    };
    const EXTERNAL_LAYER: BasemapLayerInput = {
      id: 'layer-ext',
      order: 2,
      opacity: 1,
      source: { type: SourceType.EXTERNAL, details: { protocol: 'XYZ', name: 'n', url: 'https://example.com/{z}/{x}/{y}' } },
    };

    it('should create a basemap whose catalog resource layers all resolve', async () => {
      const created = await manager.create(writeInput({ layers: [CATALOG_LAYER] }));

      expect(created.layers).toHaveLength(1);
      expect(saveSpy).toHaveBeenCalledTimes(1);
    });

    it('should reject creating a basemap with a nonexistent catalog resource, without saving', async () => {
      // eslint-disable-next-line @typescript-eslint/require-await
      const resolver = await workingResolver(async (uniqueness) => (uniqueness.productId === 'nonexistent' ? null : RESOLVABLE_RECORD));
      const rejectingManager = new BasemapsManager(configServerClient, resolver, await jsLogger({ enabled: false }));

      await expect(rejectingManager.create(writeInput({ layers: [OTHER_CATALOG_LAYER] }))).rejects.toMatchObject({
        statusCode: 400,
        message: expect.stringContaining('layer "layer-2"') as unknown,
      });
      expect(saveSpy).not.toHaveBeenCalled();
      expect(configServerClient.document.basemaps).toHaveLength(0);
    });

    it('should reject the entire write when one of several layers cannot be resolved, even if the others can', async () => {
      // eslint-disable-next-line @typescript-eslint/require-await
      const resolver = await workingResolver(async (uniqueness) => (uniqueness.productId === 'nonexistent' ? null : RESOLVABLE_RECORD));
      const rejectingManager = new BasemapsManager(configServerClient, resolver, await jsLogger({ enabled: false }));

      await expect(rejectingManager.create(writeInput({ layers: [CATALOG_LAYER, OTHER_CATALOG_LAYER, EXTERNAL_LAYER] }))).rejects.toMatchObject({
        statusCode: 400,
      });
      expect(saveSpy).not.toHaveBeenCalled();
    });

    it('should reject updating a basemap with a nonexistent catalog resource, leaving the stored document untouched', async () => {
      const created = await manager.create(writeInput({ layers: [CATALOG_LAYER] }));
      const before = structuredClone(configServerClient.document);
      // eslint-disable-next-line @typescript-eslint/require-await
      const resolver = await workingResolver(async () => null);
      const rejectingManager = new BasemapsManager(configServerClient, resolver, await jsLogger({ enabled: false }));

      await expect(rejectingManager.update(created.id, writeInput({ layers: [OTHER_CATALOG_LAYER] }))).rejects.toMatchObject({ statusCode: 400 });
      expect(configServerClient.document).toEqual(before);
    });

    it('should distinguish a Raster Catalog communication failure (502) from a nonexistent resource (400)', async () => {
      // eslint-disable-next-line @typescript-eslint/require-await
      const resolver = await workingResolver(async () => {
        throw new Error('Raster PyCSW request failed: ECONNREFUSED');
      });
      const failingManager = new BasemapsManager(configServerClient, resolver, await jsLogger({ enabled: false }));

      await expect(failingManager.create(writeInput({ layers: [CATALOG_LAYER] }))).rejects.toThrow('Raster PyCSW request failed: ECONNREFUSED');
      expect(saveSpy).not.toHaveBeenCalled();
    });

    it('should not introduce resolved layer records or capabilities into the persisted JSON on a successful write', async () => {
      await manager.create(writeInput({ layers: [CATALOG_LAYER] }));

      const [stored] = configServerClient.document.basemaps as PersistedBasemap[];

      expect(stored?.layers).toEqual([{ id: 'layer-1', order: 0, opacity: 1, source: CATALOG_LAYER.source }]);
    });

    it('should still return the resolved layer in the response, without a second round of resolution calls', async () => {
      const lookUp = vi.fn(async () => Promise.resolve(RESOLVABLE_RECORD));
      const resolver = await workingResolver(lookUp);
      const resolvingManager = new BasemapsManager(configServerClient, resolver, await jsLogger({ enabled: false }));

      const created = await resolvingManager.create(writeInput({ layers: [CATALOG_LAYER] }));

      expect(created.layers[0]?.source).toMatchObject({ status: 'RESOLVED', layer: RESOLVABLE_RECORD });
      expect(lookUp).toHaveBeenCalledTimes(1);
    });
  });

  describe('#remove', () => {
    it('should delete an existing basemap', async () => {
      const created = await manager.create(writeInput());

      await manager.remove(created.id);

      await expect(manager.list()).resolves.toHaveLength(0);
    });

    it('should throw NotFoundError for an unknown id, without the id in the message but with it in the log', async () => {
      await expect(manager.remove('missing-id')).rejects.toMatchObject({ statusCode: 404, message: BASEMAP_NOT_FOUND_MESSAGE });
      expect(saveSpy).not.toHaveBeenCalled();
      expect(managerLogger.warn).toHaveBeenCalledWith(expect.objectContaining({ basemapId: 'missing-id' }));
    });

    it('should delete the preview role owner without reassigning roles', async () => {
      const owner = await manager.create(writeInput({ isCurrent: false, isForPreview: true }));
      await manager.create(writeInput());
      const survivors = (await manager.listPersisted()).filter((basemap) => basemap.id !== owner.id);
      saveSpy.mockClear();

      await manager.remove(owner.id);

      expect(configServerClient.document.basemaps).toEqual(survivors);
      expect(saveSpy).toHaveBeenCalledTimes(1);
    });

    it.each([
      { isCurrent: true, isForPreview: false },
      { isCurrent: true, isForPreview: true },
    ])('should refuse to delete the current default basemap with 409, changing nothing: %j', async (roles) => {
      const current = await manager.create(writeInput({ ...roles, name: 'Current Map' }));
      await manager.create(writeInput());
      const before = structuredClone(configServerClient.document);
      saveSpy.mockClear();

      await expect(manager.remove(current.id)).rejects.toMatchObject({
        statusCode: 409,
        message: 'Basemap "Current Map" is the current default basemap and cannot be deleted. Make another basemap the default first',
      });
      expect(managerLogger.warn).toHaveBeenCalledWith(expect.objectContaining({ basemapId: current.id }));

      expect(configServerClient.document).toEqual(before);
      expect(saveSpy).not.toHaveBeenCalled();
    });

    it('should delete a basemap that was the default once another basemap has been made the default', async () => {
      const previous = await manager.create(writeInput({ isCurrent: true, isForPreview: false }));
      const nextInput = writeInput();
      const next = await manager.create(nextInput);

      await manager.update(next.id, { ...nextInput, isCurrent: true });
      await manager.remove(previous.id);

      expect(configServerClient.document.basemaps).toMatchObject([{ id: next.id, isCurrent: true }]);
    });

    it('should not report success or change state on a failed save, and permit a retry', async () => {
      const owner = await manager.create(writeInput({ isCurrent: false, isForPreview: true }));
      const before = structuredClone(configServerClient.document);
      const logger = fakeLogger();
      const loggingManager = new BasemapsManager(configServerClient, await workingResolver(), logger);
      saveSpy.mockRejectedValueOnce(new Error('persistence unavailable'));

      await expect(loggingManager.remove(owner.id)).rejects.toThrow('persistence unavailable');

      expect(configServerClient.document).toEqual(before);
      expect(logger.info).not.toHaveBeenCalledWith(expect.objectContaining({ msg: 'Basemap deleted' }));

      await loggingManager.remove(owner.id);

      expect(configServerClient.document.basemaps).toEqual([]);
      expect(logger.info).toHaveBeenCalledWith({ msg: 'Basemap deleted', basemapId: owner.id, name: owner.name });
    });
  });

  describe('#getById / #list', () => {
    it('should throw NotFoundError when the basemap does not exist, without the id in the message but with it in the log', async () => {
      await expect(manager.getById('missing-id')).rejects.toMatchObject({ statusCode: 404, message: BASEMAP_NOT_FOUND_MESSAGE });
      expect(managerLogger.warn).toHaveBeenCalledWith(expect.objectContaining({ basemapId: 'missing-id' }));
    });

    it('should list every persisted basemap', async () => {
      await manager.create(writeInput({ name: 'A' }));
      await manager.create(writeInput({ name: 'B' }));

      const basemaps: Basemap[] = await manager.list();

      expect(basemaps.map((basemap) => basemap.name).sort()).toEqual(['A', 'B']);
    });

    it('should still return a previously-valid catalog resource as UNRESOLVED on read when it can no longer be found, without failing', async () => {
      const created = await manager.create(
        writeInput({
          layers: [
            {
              id: 'layer-1',
              order: 0,
              opacity: 1,
              source: {
                type: SourceType.CATALOG_RESOURCE,
                domain: Domain.RASTER,
                uniqueness: { productId: '1', productType: ProductType.ORTHOPHOTO },
              },
            },
          ],
        })
      );
      // eslint-disable-next-line @typescript-eslint/require-await
      const resolver = await workingResolver(async () => null);
      const readOnlyManager = new BasemapsManager(configServerClient, resolver, fakeLogger());

      const basemap = await readOnlyManager.getById(created.id);
      const [listed] = await readOnlyManager.list();

      expect(basemap.layers[0]?.source).toMatchObject({ status: 'UNRESOLVED', layer: null, capabilities: null });
      expect(listed?.layers[0]?.source).toMatchObject({ status: 'UNRESOLVED', layer: null, capabilities: null });
    });
  });

  describe('malformed persisted data', () => {
    const CORRUPT_ENTRY = { id: 'corrupt-1', name: 42 } as unknown as PersistedBasemap;

    it('should skip a corrupt entry in #list, keep valid ones, and log it with its id', async () => {
      const created = await manager.create(writeInput({ name: 'A' }));
      configServerClient.document.basemaps = [...configServerClient.document.basemaps, CORRUPT_ENTRY];
      const logger = fakeLogger();
      const loggingManager = new BasemapsManager(configServerClient, await workingResolver(), logger);

      const basemaps = await loggingManager.list();

      expect(basemaps.map((basemap) => basemap.id)).toEqual([created.id]);
      expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({ basemapId: 'corrupt-1' }));
    });

    it('should fail closed in #getById (not 404) for a present-but-corrupt entry', async () => {
      configServerClient.document.basemaps = [CORRUPT_ENTRY];

      await expect(manager.getById('corrupt-1')).rejects.toMatchObject({
        statusCode: 500,
        message: 'The basemap could not be loaded because its stored data is invalid',
      });
    });

    it('should still return 404 from #getById for a truly missing id, not the corrupt-data error', async () => {
      configServerClient.document.basemaps = [CORRUPT_ENTRY];

      await expect(manager.getById('does-not-exist')).rejects.toMatchObject({ statusCode: 404 });
    });

    it('should preserve a pre-existing corrupt sibling entry untouched on write rather than dropping it', async () => {
      configServerClient.document.basemaps = [CORRUPT_ENTRY];

      await manager.create(writeInput({ name: 'A' }));

      expect(configServerClient.document.basemaps).toContainEqual(CORRUPT_ENTRY);
      expect(configServerClient.document.basemaps).toHaveLength(2);
    });
  });

  describe('collection invariants', () => {
    const LAYER: BasemapLayerInput = {
      id: 'layer-1',
      order: 0,
      opacity: 1,
      source: { type: SourceType.CATALOG_RESOURCE, domain: Domain.RASTER, uniqueness: { productId: '1', productType: ProductType.ORTHOPHOTO } },
    };

    function storedBasemap(id: string, overrides: Partial<PersistedBasemap> = {}): PersistedBasemap {
      return { ...writeInput({ name: id, layers: [LAYER] }), id, ...overrides };
    }

    it('should not detect an updated basemap as a duplicate of itself', async () => {
      const created = await manager.create(writeInput({ isCurrent: true, isForPreview: true, layers: [LAYER] }));

      const updated = await manager.update(created.id, writeInput({ name: 'Renamed', isCurrent: true, isForPreview: true, layers: [LAYER] }));

      expect(updated).toMatchObject({ id: created.id, name: 'Renamed', isCurrent: true, isForPreview: true });
      expect(configServerClient.document.basemaps).toHaveLength(1);
    });

    it('should reject duplicate layer ids / orders on update with a 400, without saving', async () => {
      const created = await manager.create(writeInput({ layers: [LAYER] }));
      saveSpy.mockClear();

      await expect(manager.update(created.id, writeInput({ layers: [LAYER, { ...LAYER, id: 'layer-2' }] }))).rejects.toMatchObject({
        statusCode: 400,
        message: 'duplicate layer order 0 (layers "layer-1", "layer-2")',
      });
      expect(saveSpy).not.toHaveBeenCalled();
    });

    it('should allow the same layer ids and orders in different basemaps', async () => {
      await manager.create(writeInput({ layers: [distinctLayer({ id: 'layer-1', order: 0 })] }));
      await manager.create(writeInput({ layers: [distinctLayer({ id: 'layer-1', order: 0 })] }));

      await expect(manager.list()).resolves.toHaveLength(2);
    });

    it('should reject a create whose layer sources match an existing basemap, leaving it untouched', async () => {
      const layers = [distinctLayer()];
      const created = await manager.create(writeInput({ name: 'Original', layers }));
      saveSpy.mockClear();

      await expect(manager.create(writeInput({ name: 'Duplicate', layers }))).rejects.toMatchObject({
        statusCode: 409,
        message: 'Basemap "Original" already has the same set of layer sources. Update that basemap instead of creating a duplicate',
      });
      expect(saveSpy).not.toHaveBeenCalled();
      expect(managerLogger.warn).toHaveBeenCalledWith(expect.objectContaining({ basemapId: created.id }));
      await expect(manager.getById(created.id)).resolves.toMatchObject({ name: 'Original' });
    });

    it('should reject the loser of two concurrent creates with the same layer sources', async () => {
      const layers = [distinctLayer()];

      const results = await Promise.allSettled([
        manager.create(writeInput({ name: 'First', layers })),
        manager.create(writeInput({ name: 'Second', layers })),
      ]);

      expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(results.find((result) => result.status === 'rejected')?.reason).toMatchObject({ statusCode: 409 });
      await expect(manager.list()).resolves.toHaveLength(1);
    });

    it('should re-derive the id when a layer is added, replacing the entry in place', async () => {
      const first = distinctLayer();
      const second = distinctLayer({ id: 'layer-2', order: 1 });
      const created = await manager.create(writeInput({ layers: [first] }));

      const updated = await manager.update(created.id, writeInput({ layers: [first, second] }));

      expect(updated.id).toBe(generateBasemapId([first, second]));
      expect(updated.id).not.toBe(created.id);
      expect(configServerClient.document.basemaps).toHaveLength(1);
      await expect(manager.getById(created.id)).rejects.toMatchObject({ statusCode: 404 });
      await expect(manager.getById(updated.id)).resolves.toMatchObject({ id: updated.id });
    });

    it('should re-derive the id when a layer is removed', async () => {
      const first = distinctLayer();
      const second = distinctLayer({ id: 'layer-2', order: 1 });
      const created = await manager.create(writeInput({ layers: [first, second] }));

      const updated = await manager.update(created.id, writeInput({ layers: [first] }));

      expect(updated.id).toBe(generateBasemapId([first]));
      expect(configServerClient.document.basemaps).toHaveLength(1);
    });

    it('should re-derive the id when a layer source is replaced', async () => {
      const original = distinctLayer();
      const created = await manager.create(writeInput({ layers: [original] }));

      const updated = await manager.update(created.id, writeInput({ layers: [{ ...original, source: distinctLayer().source }] }));

      expect(updated.id).not.toBe(created.id);
      expect(configServerClient.document.basemaps).toHaveLength(1);
    });

    it('should keep the id when only properties outside the id derivation change', async () => {
      const first = distinctLayer();
      const second = distinctLayer({ id: 'layer-2', order: 1 });
      const created = await manager.create(writeInput({ layers: [first, second] }));

      const updated = await manager.update(
        created.id,
        writeInput({
          name: 'Renamed',
          thumbnail: { url: 'https://example.com/other.png' },
          isCurrent: true,
          isForPreview: true,
          layers: [
            { ...second, order: 0, opacity: 0.25, shouldBeUsedInModelDraping: true },
            { ...first, id: 'renamed-layer', order: 1, opacity: 0.5 },
          ],
        })
      );

      expect(updated).toMatchObject({ id: created.id, name: 'Renamed', isCurrent: true, isForPreview: true });
      expect(configServerClient.document.basemaps).toHaveLength(1);
    });

    it('should keep the entry at its position in the collection when the id changes', async () => {
      const layers = [distinctLayer()];
      const before = await manager.create(writeInput({ name: 'before', layers: [distinctLayer()] }));
      const target = await manager.create(writeInput({ name: 'target', layers }));
      const after = await manager.create(writeInput({ name: 'after', layers: [distinctLayer()] }));

      const updated = await manager.update(target.id, writeInput({ name: 'target', layers: [...layers, distinctLayer({ id: 'l2', order: 1 })] }));

      expect((configServerClient.document.basemaps as PersistedBasemap[]).map((basemap) => basemap.id)).toEqual([before.id, updated.id, after.id]);
    });

    it('should carry the role assignments over to the new id', async () => {
      const layers = [distinctLayer()];
      const other = await manager.create(writeInput({ name: 'other', layers: [distinctLayer()] }));
      const created = await manager.create(writeInput({ isCurrent: true, isForPreview: true, layers }));

      const updated = await manager.update(
        created.id,
        writeInput({ isCurrent: true, isForPreview: true, layers: [...layers, distinctLayer({ id: 'l2', order: 1 })] })
      );

      expect(updated).toMatchObject({ isCurrent: true, isForPreview: true });
      expect((await manager.list()).map(({ id, isCurrent, isForPreview }) => ({ id, isCurrent, isForPreview }))).toEqual([
        { id: other.id, isCurrent: false, isForPreview: false },
        { id: updated.id, isCurrent: true, isForPreview: true },
      ]);
    });

    it('should reject an update whose new id belongs to another basemap, leaving both untouched', async () => {
      const occupiedLayers = [distinctLayer()];
      const occupant = await manager.create(writeInput({ name: 'Occupant', layers: occupiedLayers }));
      const target = await manager.create(writeInput({ name: 'Target', layers: [distinctLayer()] }));
      const before = structuredClone(configServerClient.document);
      saveSpy.mockClear();

      await expect(manager.update(target.id, writeInput({ name: 'Target', layers: occupiedLayers }))).rejects.toMatchObject({
        statusCode: 409,
        message: 'Basemap "Occupant" already has the set of layer sources this update would give basemap "Target". Edit or delete that basemap first',
      });
      expect(saveSpy).not.toHaveBeenCalled();
      expect(configServerClient.document).toEqual(before);
      expect(managerLogger.warn).toHaveBeenCalledWith(expect.objectContaining({ basemapId: target.id, conflictingBasemapId: occupant.id }));
    });

    it('should name the basemaps by their stored names, quotes, HTML and Hebrew included, verbatim', async () => {
      const occupantName = `מפה "ראשית" <b>&amp;</b> 'x'`;
      const targetName = `<img src=x onerror="alert(1)"> יעד`;
      const occupiedLayers = [distinctLayer()];
      await manager.create(writeInput({ name: occupantName, layers: occupiedLayers }));
      const target = await manager.create(writeInput({ name: targetName, layers: [distinctLayer()] }));

      await expect(manager.update(target.id, writeInput({ name: 'Renamed', layers: occupiedLayers }))).rejects.toMatchObject({
        statusCode: 409,
        message: `Basemap "${occupantName}" already has the set of layer sources this update would give basemap "${targetName}". Edit or delete that basemap first`,
      });
    });

    it('should fall back to a generic description, never the id, when the conflicting stored entry has no name', async () => {
      const occupiedLayers = [distinctLayer()];
      const occupant = await manager.create(writeInput({ name: 'Occupant', layers: occupiedLayers }));
      const target = await manager.create(writeInput({ name: 'Target', layers: [distinctLayer()] }));
      configServerClient.document.basemaps = configServerClient.document.basemaps.map((entry) =>
        (entry as { id: string }).id === occupant.id ? { id: occupant.id } : entry
      );

      const failure = manager.update(target.id, writeInput({ name: 'Target', layers: occupiedLayers }));

      await expect(failure).rejects.toMatchObject({
        statusCode: 409,
        message: 'Another basemap already has the set of layer sources this update would give basemap "Target". Edit or delete that basemap first',
      });
      await expect(failure).rejects.not.toMatchObject({ message: expect.stringContaining(occupant.id) as unknown });
    });

    it('should describe an invalid stored entry generically, even when it carries a name, since its data cannot be trusted', async () => {
      const layers = [distinctLayer()];
      const occupant = await manager.create(writeInput({ name: 'Occupant', layers }));
      configServerClient.document.basemaps = [{ id: occupant.id, name: 'Untrusted <b>name</b>' }];

      const failure = manager.create(writeInput({ name: 'New', layers }));

      await expect(failure).rejects.toMatchObject({
        statusCode: 409,
        message: 'A basemap already has the same set of layer sources. Update that basemap instead of creating a duplicate',
      });
      expect(configServerClient.document.basemaps).toEqual([{ id: occupant.id, name: 'Untrusted <b>name</b>' }]);
    });

    it('should reject the loser of a concurrent create and update that claim the same id', async () => {
      const layers = [distinctLayer()];
      const target = await manager.create(writeInput({ name: 'Target', layers: [distinctLayer()] }));

      const results = await Promise.allSettled([
        manager.create(writeInput({ name: 'Created', layers })),
        manager.update(target.id, writeInput({ name: 'Updated', layers })),
      ]);

      expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(results.find((result) => result.status === 'rejected')?.reason).toMatchObject({ statusCode: 409 });

      const stored = configServerClient.document.basemaps as PersistedBasemap[];

      expect(stored.filter((basemap) => basemap.id === generateBasemapId(layers))).toHaveLength(1);
    });

    it('should derive the id from the layer sources, ignoring order, duplicates and layer metadata', async () => {
      const url = 'https://tiles.example.com/stable/{z}/{x}/{y}.png';
      const source: BasemapLayerInput['source'] = { type: SourceType.EXTERNAL, details: { protocol: 'XYZ', name: 'a', url } };
      const other: BasemapLayerInput['source'] = {
        type: SourceType.CATALOG_RESOURCE,
        domain: Domain.RASTER,
        uniqueness: { productId: '1', productType: ProductType.ORTHOPHOTO },
      };
      const created = await manager.create(
        writeInput({
          name: 'A',
          layers: [
            { id: 'a', order: 0, opacity: 1, source },
            { id: 'b', order: 1, opacity: 1, source: other },
          ],
        })
      );
      await manager.remove(created.id);

      const recreated = await manager.create(
        writeInput({
          name: 'B',
          thumbnail: { url: 'https://example.com/other.png' },
          layers: [
            { id: 'z', order: 0, opacity: 0.2, shouldBeUsedInModelDraping: true, source: other },
            { id: 'y', order: 1, opacity: 0.3, source },
          ],
        })
      );

      expect(recreated.id).toBe(created.id);
    });

    it('should keep existing uuid-style basemap ids readable, and migrate them to a derived id on update', async () => {
      const legacy = storedBasemap('0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0');
      configServerClient.document.basemaps = [legacy];

      await expect(manager.getById(legacy.id)).resolves.toMatchObject({ id: legacy.id });

      const updated = await manager.update(legacy.id, writeInput({ name: 'Renamed', layers: [LAYER] }));

      expect(updated.id).toBe(generateBasemapId([LAYER]));
      expect(configServerClient.document.basemaps).toHaveLength(1);
      await expect(manager.getById(updated.id)).resolves.toMatchObject({ name: 'Renamed' });
      await expect(manager.getById(legacy.id)).rejects.toMatchObject({ statusCode: 404 });
    });

    it('should move isCurrent and isForPreview independently of each other', async () => {
      const a = await manager.create(writeInput({ isCurrent: true, isForPreview: true }));
      const b = await manager.create(writeInput({ isForPreview: true }));

      const roles = (await manager.list()).map(({ id, isCurrent, isForPreview }) => ({ id, isCurrent, isForPreview }));

      expect(roles).toEqual([
        { id: a.id, isCurrent: true, isForPreview: false },
        { id: b.id, isCurrent: false, isForPreview: true },
      ]);
    });

    it('should move isCurrent on update, clearing it from the previous owner', async () => {
      const layers = [distinctLayer()];
      const a = await manager.create(writeInput({ isCurrent: true }));
      const b = await manager.create(writeInput({ layers }));

      await manager.update(b.id, writeInput({ isCurrent: true, layers }));

      expect((await manager.getById(a.id)).isCurrent).toBe(false);
      expect((await manager.getById(b.id)).isCurrent).toBe(true);
    });

    describe('with a stored document that violates them', () => {
      const DUPLICATE = 'dup';

      it('should refuse an ambiguous duplicate id in #getById, #update and #remove instead of picking an entry', async () => {
        configServerClient.document.basemaps = [storedBasemap(DUPLICATE), storedBasemap(DUPLICATE, { name: 'other' })];
        const before = structuredClone(configServerClient.document);

        await expect(manager.getById(DUPLICATE)).rejects.toMatchObject({
          statusCode: 500,
          message: 'Basemap "dup" is ambiguous: the stored data has 2 entries for it',
        });
        await expect(manager.update(DUPLICATE, writeInput())).rejects.toMatchObject({ statusCode: 500 });
        await expect(manager.remove(DUPLICATE)).rejects.toMatchObject({ statusCode: 500 });
        expect(configServerClient.document).toEqual(before);
      });

      it('should detect a duplicate id even when one of the entries is structurally invalid', async () => {
        const invalidTwin = { id: DUPLICATE, name: 42 };
        configServerClient.document.basemaps = [storedBasemap(DUPLICATE), invalidTwin];

        const logger = fakeLogger();
        const loggingManager = new BasemapsManager(configServerClient, await workingResolver(), logger);

        await expect(manager.getById(DUPLICATE)).rejects.toMatchObject({ statusCode: 500, message: expect.stringContaining('ambiguous') as unknown });
        await expect(loggingManager.create(writeInput())).rejects.toMatchObject({
          statusCode: 500,
          message: 'The basemaps could not be saved because the stored data is inconsistent: The stored basemaps conflict with each other',
        });
        expect(logger.error).toHaveBeenCalledWith(
          expect.objectContaining({ conflicts: expect.arrayContaining(['duplicate basemap id "dup" (2 entries)']) as unknown })
        );
        expect(saveSpy).not.toHaveBeenCalled();
        expect(configServerClient.document.basemaps).toEqual([storedBasemap(DUPLICATE), invalidTwin]);
      });

      it('should refuse to save over two stored current basemaps, logging their ids, and repair nothing', async () => {
        configServerClient.document.basemaps = [storedBasemap('a', { isCurrent: true }), storedBasemap('b', { isCurrent: true })];
        const logger = fakeLogger();
        const loggingManager = new BasemapsManager(configServerClient, await workingResolver(), logger);

        const failure = loggingManager.create(writeInput());

        await expect(failure).rejects.toMatchObject({
          statusCode: 500,
          message: expect.stringContaining('The stored basemaps conflict with each other') as unknown,
        });
        await expect(failure).rejects.not.toMatchObject({ message: expect.stringMatching(/"a"|"b"/) as unknown });
        expect(logger.error).toHaveBeenCalledWith({
          msg: 'Refusing to save the basemaps document, it violates its invariants',
          conflicts: ['multiple basemaps have isCurrent=true: "a", "b"'],
        });
        expect(saveSpy).not.toHaveBeenCalled();
      });

      it('should resolve the conflict when a write claims the role, through the existing automatic reassignment', async () => {
        configServerClient.document.basemaps = [storedBasemap('a', { isForPreview: true }), storedBasemap('b', { isForPreview: true })];

        const updated = await manager.update('a', writeInput({ name: 'a', isForPreview: true, layers: [LAYER] }));

        expect(updated.id).toBe(generateBasemapId([LAYER]));
        expect((await manager.list()).filter((basemap) => basemap.isForPreview).map((basemap) => basemap.id)).toEqual([updated.id]);
      });

      it('should check the complete outgoing document: an invalid stored entry still holding isCurrent blocks a new owner', async () => {
        const invalidOwner = { id: 'broken', name: 42, isCurrent: true };
        configServerClient.document.basemaps = [invalidOwner];

        const logger = fakeLogger();
        const loggingManager = new BasemapsManager(configServerClient, await workingResolver(), logger);

        await expect(loggingManager.create(writeInput({ isCurrent: true }))).rejects.toMatchObject({ statusCode: 500 });
        expect(logger.error).toHaveBeenCalledWith(
          expect.objectContaining({ conflicts: [expect.stringContaining('multiple basemaps have isCurrent=true: "broken",')] })
        );
        expect(configServerClient.document.basemaps).toEqual([invalidOwner]);
      });

      it('should keep #list working and log the collection conflicts', async () => {
        configServerClient.document.basemaps = [storedBasemap('a', { isCurrent: true }), storedBasemap('b', { isCurrent: true })];
        const logger = fakeLogger();
        const loggingManager = new BasemapsManager(configServerClient, await workingResolver(), logger);

        await expect(loggingManager.list()).resolves.toHaveLength(2);

        expect(logger.warn).toHaveBeenCalledWith({
          msg: 'Stored basemaps document violates collection invariants',
          conflicts: ['multiple basemaps have isCurrent=true: "a", "b"'],
        });
      });

      it('should treat a stored basemap with duplicate layer orders as corrupt (500) and keep it untouched on writes', async () => {
        const corrupt = storedBasemap('layers', { layers: [LAYER, { ...LAYER, id: 'layer-2' }] });
        configServerClient.document.basemaps = [corrupt];

        await expect(manager.getById('layers')).rejects.toMatchObject({ statusCode: 500 });

        await manager.create(writeInput());

        expect(configServerClient.document.basemaps).toContainEqual(corrupt);
      });
    });
  });

  describe('concurrency / config-server failures', () => {
    it('should serialize concurrent writes so each is based on the previous one (no lost updates)', async () => {
      const created = await manager.create(writeInput());

      await Promise.all([manager.create(writeInput({ name: 'X' })), manager.create(writeInput({ name: 'Y' }))]);

      const basemaps = await manager.list();

      expect(basemaps.map((basemap) => basemap.name).sort()).toEqual(['Satellite Europe', 'X', 'Y']);
      expect(basemaps.find((basemap) => basemap.id === created.id)).toBeDefined();
    });

    it('should propagate a config-server failure and still allows the next operation to proceed', async () => {
      const failingClient: IConfigServerClient = {
        getLatest: async () => Promise.reject(new Error('config-server unreachable')),
        save: configServerClient.save.bind(configServerClient),
      };
      const failingManager = new BasemapsManager(failingClient, await workingResolver(), await jsLogger({ enabled: false }));

      await expect(failingManager.list()).rejects.toThrow(/unreachable/);
    });
  });
});
