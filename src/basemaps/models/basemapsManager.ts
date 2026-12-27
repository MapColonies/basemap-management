import { inject, injectable } from 'tsyringe';
import type { Logger } from '@map-colonies/js-logger';
import { SourceType } from '@map-colonies/app-shared';
import { generateBasemapId } from '@map-colonies/app-shared/node';
import { SERVICES } from '@common/constants';
import { ConflictError, CorruptPersistedDataError, NotFoundError, ValidationError } from '@common/errors';
import { CONFIG_SERVER_CLIENT, type IConfigServerClient, type IConfigServerDocument } from '@src/clients/configServer/configServerClient';
import { applyDefaultRoles } from './defaultRolePolicy';
import { findCollectionConflicts, findLayerConflicts } from './basemapInvariants';
import { validateBasemapWriteInput } from './basemapValidation';
import { splitPersistedBasemaps, type SplitPersistedBasemaps } from './persistedBasemapValidation';
import { CatalogResourceResolver, type SourceResolver } from './catalogResourceResolver';
import {
  Status,
  type Basemap,
  type BasemapLayerInput,
  type BasemapLayerOutput,
  type BasemapWriteInput,
  type PersistedBasemap,
  type RasterUniqueness,
} from './types';

const BASEMAP_NOT_FOUND_MESSAGE = 'Basemap was not found';

type StoredBasemaps = SplitPersistedBasemaps & { rawEntries: readonly unknown[] };

@injectable()
class BasemapsManager {
  private writeQueue: Promise<unknown> = Promise.resolve();

  public constructor(
    @inject(CONFIG_SERVER_CLIENT) private readonly configServerClient: IConfigServerClient,
    @inject(CatalogResourceResolver) private readonly resolver: CatalogResourceResolver,
    @inject(SERVICES.LOGGER) private readonly logger: Logger
  ) {}

  public async list(): Promise<Basemap[]> {
    const basemaps = await this.listPersisted();
    const resolve = this.resolver.createScope();
    return Promise.all(basemaps.map(async (basemap) => this.toOutput(basemap, resolve)));
  }

  public async listPersisted(): Promise<PersistedBasemap[]> {
    const { document } = await this.configServerClient.getLatest();
    const { valid } = splitPersistedBasemaps(document.basemaps, this.logger);
    this.warnOnCollectionConflicts(document.basemaps);
    return valid;
  }

  public async getById(id: string): Promise<Basemap> {
    return this.toOutput(await this.getPersistedById(id));
  }

  public async create(rawInput: BasemapWriteInput): Promise<Basemap> {
    this.logger.info({ msg: 'Creating basemap', name: rawInput.name });
    const input = validateBasemapWriteInput(rawInput);
    const resolvedLayers = await this.resolveForWrite(input.layers);

    const id = generateBasemapId(input.layers);

    const created = await this.mutate(({ valid: basemaps, invalidIds }) => {
      const existing = basemaps.find((candidate) => candidate.id === id);
      if (existing !== undefined || invalidIds.has(id)) {
        this.logger.warn({ msg: 'refused to create a basemap whose layer sources match an existing basemap', basemapId: id });
        throw new ConflictError(
          `${describeBasemap(existing, 'A basemap')} already has the same set of layer sources. Update that basemap instead of creating a duplicate`
        );
      }
      const persisted: PersistedBasemap = {
        id,
        name: input.name,
        thumbnail: input.thumbnail,
        isCurrent: false,
        isForPreview: false,
        layers: input.layers.map(toPersistedLayer),
      };
      const next = applyDefaultRoles([...basemaps, persisted], id, { isCurrent: input.isCurrent, isForPreview: input.isForPreview });
      return { next, result: getOrThrow(next, id) };
    });
    this.logger.info({ msg: 'Basemap created', basemapId: id, name: created.name });
    return assembleBasemap(created, resolvedLayers);
  }

  public async update(id: string, rawInput: BasemapWriteInput): Promise<Basemap> {
    this.logger.info({
      msg: 'Updating basemap',
      basemapId: id,
      name: rawInput.name,
      isCurrent: rawInput.isCurrent,
      isForPreview: rawInput.isForPreview,
    });
    const input = validateBasemapWriteInput(rawInput);
    const resolvedLayers = await this.resolveForWrite(input.layers);

    const nextId = generateBasemapId(input.layers);

    const updated = await this.mutate(({ valid: basemaps, invalidIds, rawEntries }) => {
      assertUnambiguousId(rawEntries, basemaps, id);
      const target = basemaps.find((candidate) => candidate.id === id);
      if (!target) {
        this.logger.warn({ msg: 'Basemap to update was not found', basemapId: id });
        throw new NotFoundError(BASEMAP_NOT_FOUND_MESSAGE);
      }
      const occupant = basemaps.find((candidate) => candidate.id === nextId);
      if (nextId !== id && (occupant !== undefined || invalidIds.has(nextId))) {
        this.logger.warn({
          msg: 'Refused to update a basemap to layer sources that another basemap has',
          basemapId: id,
          conflictingBasemapId: nextId,
        });
        throw new ConflictError(
          `${describeBasemap(occupant, 'Another basemap')} already has the set of layer sources this update would give basemap "${target.name}". Edit or delete that basemap first`
        );
      }
      const merged = basemaps.map((candidate) =>
        candidate.id === id ? { ...input, id: nextId, layers: input.layers.map(toPersistedLayer) } : candidate
      );
      const next = applyDefaultRoles(merged, nextId, { isCurrent: input.isCurrent, isForPreview: input.isForPreview });
      return { next, result: getOrThrow(next, nextId) };
    });
    this.logger.info({ msg: 'Basemap updated', basemapId: id, name: updated.name, ...(nextId === id ? {} : { newBasemapId: nextId }) });
    return assembleBasemap(updated, resolvedLayers);
  }

  public async remove(id: string): Promise<void> {
    this.logger.info({ msg: 'Deleting basemap', basemapId: id });
    const removed = await this.mutate(({ valid: basemaps, rawEntries }) => {
      assertUnambiguousId(rawEntries, basemaps, id);
      const target = basemaps.find((candidate) => candidate.id === id);
      if (!target) {
        this.logger.warn({ msg: 'Basemap to delete was not found', basemapId: id });
        throw new NotFoundError(BASEMAP_NOT_FOUND_MESSAGE);
      }
      if (target.isCurrent) {
        this.logger.warn({ msg: 'Refused to delete the current default basemap', basemapId: id });
        throw new ConflictError(
          `Basemap "${target.name}" is the current default basemap and cannot be deleted. Make another basemap the default first`
        );
      }
      return { next: basemaps.filter((candidate) => candidate.id !== id), result: target };
    });
    this.logger.info({ msg: 'Basemap deleted', basemapId: id, name: removed.name });
  }

  private async getPersistedById(id: string): Promise<PersistedBasemap> {
    const { document } = await this.configServerClient.getLatest();
    const { valid, invalidIds } = splitPersistedBasemaps(document.basemaps, this.logger);
    this.warnOnCollectionConflicts(document.basemaps);
    assertUnambiguousId(document.basemaps, valid, id);

    const basemap = valid.find((candidate) => candidate.id === id);
    if (basemap) {
      return basemap;
    }
    if (invalidIds.has(id)) {
      throw new CorruptPersistedDataError('The basemap could not be loaded because its stored data is invalid');
    }
    this.logger.warn({ msg: BASEMAP_NOT_FOUND_MESSAGE, basemapId: id });
    throw new NotFoundError(BASEMAP_NOT_FOUND_MESSAGE);
  }

  private async toOutput(basemap: PersistedBasemap, resolve: SourceResolver = this.resolver.createScope()): Promise<Basemap> {
    const layers = await Promise.all(basemap.layers.map(async (layer) => this.toOutputLayer(layer, resolve)));
    return assembleBasemap(basemap, layers);
  }

  private async toOutputLayer(layer: BasemapLayerInput, resolve: SourceResolver): Promise<BasemapLayerOutput> {
    const source = await resolve(layer.source);
    return { id: layer.id, order: layer.order, opacity: layer.opacity, shouldBeUsedInModelDraping: layer.shouldBeUsedInModelDraping, source };
  }

  private async resolveForWrite(layers: BasemapLayerInput[]): Promise<BasemapLayerOutput[]> {
    const resolve = this.resolver.createScope({ strict: true });
    const resolvedLayers = await Promise.all(layers.map(async (layer) => this.toOutputLayer(layer, resolve)));

    const unresolved = resolvedLayers.filter((layer) => layer.source.status === Status.UNRESOLVED);
    if (unresolved.length > 0) {
      const descriptions = unresolved.map((layer) => {
        const { uniqueness } = layer.source as { uniqueness: RasterUniqueness };
        return `layer "${layer.id}" (productId "${uniqueness.productId}", productType "${uniqueness.productType}")`;
      });
      throw new ValidationError(`The following catalog resource layers do not exist in the raster catalog: ${descriptions.join('; ')}`);
    }
    return resolvedLayers;
  }

  private warnOnCollectionConflicts(rawEntries: readonly unknown[]): void {
    const conflicts = findCollectionConflicts(rawEntries);
    if (conflicts.length > 0) {
      this.logger.warn({ msg: 'Stored basemaps document violates collection invariants', conflicts });
    }
  }

  private async mutate<T>(fn: (stored: StoredBasemaps) => { next: PersistedBasemap[]; result: T }): Promise<T> {
    const run = async (): Promise<T> => {
      const { document, version } = await this.configServerClient.getLatest();
      const split = splitPersistedBasemaps(document.basemaps, this.logger);
      const { next, result } = fn({ ...split, rawEntries: document.basemaps });
      const outgoing = [...split.invalidRaw, ...next];
      this.assertDocumentInvariants(next, outgoing);
      await this.configServerClient.save({ basemaps: outgoing } as IConfigServerDocument, version);
      return result;
    };

    const resultPromise = this.writeQueue.then(run, run);
    this.writeQueue = resultPromise.then(
      () => undefined,
      () => undefined
    );
    return resultPromise;
  }

  private assertDocumentInvariants(next: readonly PersistedBasemap[], outgoing: readonly unknown[]): void {
    const collectionConflicts = findCollectionConflicts(outgoing);
    const layerConflicts = next
      .map((basemap) => ({ basemap, conflicts: findLayerConflicts(basemap.layers) }))
      .filter(({ conflicts }) => conflicts.length > 0);
    if (collectionConflicts.length === 0 && layerConflicts.length === 0) {
      return;
    }
    this.logger.error({
      msg: 'Refusing to save the basemaps document, it violates its invariants',
      conflicts: [
        ...collectionConflicts,
        ...layerConflicts.flatMap(({ basemap, conflicts }) => conflicts.map((conflict) => `basemap "${basemap.id}": ${conflict}`)),
      ],
    });
    const problems = [
      ...(collectionConflicts.length > 0 ? ['the stored basemaps conflict with each other'] : []),
      ...layerConflicts.map(({ basemap }) => `basemap "${basemap.name}" has conflicting layers`),
    ];
    throw new CorruptPersistedDataError(`The basemaps could not be saved because the stored data is inconsistent: ${problems.join('; ')}`);
  }
}

function assembleBasemap(basemap: PersistedBasemap, layers: BasemapLayerOutput[]): Basemap {
  return {
    id: basemap.id,
    name: basemap.name,
    thumbnail: basemap.thumbnail,
    isCurrent: basemap.isCurrent,
    isForPreview: basemap.isForPreview,
    layers,
  };
}

function toPersistedLayer({ id, order, opacity, shouldBeUsedInModelDraping, source }: BasemapLayerInput): BasemapLayerInput {
  const persistedSource: BasemapLayerInput['source'] =
    source.type === SourceType.CATALOG_RESOURCE
      ? {
          type: source.type,
          domain: source.domain,
          uniqueness: { productId: source.uniqueness.productId, productType: source.uniqueness.productType },
        }
      : { type: source.type, details: source.details };
  return { id, order, opacity, shouldBeUsedInModelDraping, source: persistedSource };
}

function describeBasemap(basemap: PersistedBasemap | undefined, fallback: string): string {
  return basemap === undefined ? fallback : `Basemap "${basemap.name}"`;
}

function assertUnambiguousId(rawEntries: readonly unknown[], basemaps: readonly PersistedBasemap[], id: string): void {
  const matches = rawEntries.filter((entry) => (entry as { id?: unknown } | null)?.id === id).length;
  if (matches > 1) {
    const basemap = basemaps.find((candidate) => candidate.id === id);
    throw new CorruptPersistedDataError(`${describeBasemap(basemap, 'The basemap')} is ambiguous: the stored data has ${matches} entries for it`);
  }
}

function getOrThrow(basemaps: PersistedBasemap[], id: string): PersistedBasemap {
  const basemap = basemaps.find((candidate) => candidate.id === id);
  /* istanbul ignore next -- defensive: `id` was just inserted/confirmed present by the caller */
  if (!basemap) {
    throw new NotFoundError(BASEMAP_NOT_FOUND_MESSAGE);
  }
  return basemap;
}

export { BasemapsManager, BASEMAP_NOT_FOUND_MESSAGE };
