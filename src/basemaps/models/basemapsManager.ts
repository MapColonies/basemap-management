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
import { splitPersistedBasemaps } from './persistedBasemapValidation';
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

const BASEMAP_NOT_FOUND_MESSAGE = 'the basemap was not found; it may have been deleted';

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
    const input = validateBasemapWriteInput(rawInput);
    const resolvedLayers = await this.resolveForWrite(input.layers);

    const id = generateBasemapId(input.layers);

    const created = await this.mutate((basemaps, rawEntries) => {
      const existing = findEntryById(rawEntries, id);
      if (existing !== undefined) {
        this.logger.warn({ msg: 'refused to create a basemap whose layer sources match an existing basemap', basemapId: id });
        throw new ConflictError(
          `${describeBasemap(existing, 'a basemap')} already has the same set of layer sources; update that basemap instead of creating a duplicate`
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
      this.logger.info({ msg: 'basemap created', basemapId: id });
      return { next, result: getOrThrow(next, id) };
    });
    return assembleBasemap(created, resolvedLayers);
  }

  public async update(id: string, rawInput: BasemapWriteInput): Promise<Basemap> {
    const input = validateBasemapWriteInput(rawInput);
    const resolvedLayers = await this.resolveForWrite(input.layers);

    const nextId = generateBasemapId(input.layers);

    const updated = await this.mutate((basemaps, rawEntries) => {
      assertUnambiguousId(rawEntries, id);
      const target = basemaps.find((candidate) => candidate.id === id);
      if (!target) {
        this.logger.warn({ msg: 'basemap to update was not found', basemapId: id });
        throw new NotFoundError(BASEMAP_NOT_FOUND_MESSAGE);
      }
      const occupant = nextId === id ? undefined : findEntryById(rawEntries, nextId);
      if (occupant !== undefined) {
        this.logger.warn({
          msg: 'refused to update a basemap to layer sources that another basemap has',
          basemapId: id,
          conflictingBasemapId: nextId,
        });
        throw new ConflictError(
          `${describeBasemap(occupant, 'another basemap')} already has the set of layer sources this update would give ${describeBasemap(target, 'this basemap')}; edit or delete that basemap first`
        );
      }
      const merged = basemaps.map((candidate) =>
        candidate.id === id ? { ...input, id: nextId, layers: input.layers.map(toPersistedLayer) } : candidate
      );
      const next = applyDefaultRoles(merged, nextId, { isCurrent: input.isCurrent, isForPreview: input.isForPreview });
      this.logger.info({ msg: 'basemap updated', basemapId: id, ...(nextId === id ? {} : { newBasemapId: nextId }) });
      return { next, result: getOrThrow(next, nextId) };
    });
    return assembleBasemap(updated, resolvedLayers);
  }

  public async remove(id: string): Promise<void> {
    await this.mutate((basemaps, rawEntries) => {
      assertUnambiguousId(rawEntries, id);
      const target = basemaps.find((candidate) => candidate.id === id);
      if (!target) {
        this.logger.warn({ msg: 'basemap to delete was not found', basemapId: id });
        throw new NotFoundError(BASEMAP_NOT_FOUND_MESSAGE);
      }
      if (target.isCurrent) {
        this.logger.warn({ msg: 'refused to delete the current default basemap', basemapId: id });
        throw new ConflictError(
          `${describeBasemap(target, 'this basemap')} is the current default basemap and cannot be deleted; make another basemap the default first`
        );
      }
      return { next: basemaps.filter((candidate) => candidate.id !== id), result: undefined };
    });
    this.logger.info({ msg: 'basemap deleted', basemapId: id });
  }

  private async getPersistedById(id: string): Promise<PersistedBasemap> {
    const { document } = await this.configServerClient.getLatest();
    const { valid, invalidIds } = splitPersistedBasemaps(document.basemaps, this.logger);
    this.warnOnCollectionConflicts(document.basemaps);
    assertUnambiguousId(document.basemaps, id);

    const basemap = valid.find((candidate) => candidate.id === id);
    if (basemap) {
      return basemap;
    }
    if (invalidIds.has(id)) {
      throw new CorruptPersistedDataError(`basemap "${id}" could not be loaded`);
    }
    this.logger.warn({ msg: 'basemap was not found', basemapId: id });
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
      throw new ValidationError(`the following catalog resource layers do not exist in the raster catalog: ${descriptions.join('; ')}`);
    }
    return resolvedLayers;
  }

  private warnOnCollectionConflicts(rawEntries: readonly unknown[]): void {
    const conflicts = findCollectionConflicts(rawEntries);
    if (conflicts.length > 0) {
      this.logger.warn({ msg: 'stored basemaps document violates collection invariants', conflicts });
    }
  }

  private async mutate<T>(fn: (basemaps: PersistedBasemap[], rawEntries: readonly unknown[]) => { next: PersistedBasemap[]; result: T }): Promise<T> {
    const run = async (): Promise<T> => {
      const { document, version } = await this.configServerClient.getLatest();
      const { valid, invalidRaw } = splitPersistedBasemaps(document.basemaps, this.logger);
      const { next, result } = fn(valid, document.basemaps);
      const outgoing = [...invalidRaw, ...next];
      assertDocumentInvariants(next, outgoing);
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

function findEntryById(rawEntries: readonly unknown[], id: string): unknown {
  return rawEntries.find((entry) => (entry as { id?: unknown } | null)?.id === id);
}

function describeBasemap(entry: unknown, fallback: string): string {
  const name = (entry as { name?: unknown } | null)?.name;
  return typeof name === 'string' && name.trim() !== '' ? `basemap "${name}"` : fallback;
}

function assertUnambiguousId(rawEntries: readonly unknown[], id: string): void {
  const matches = rawEntries.filter((entry) => (entry as { id?: unknown } | null)?.id === id).length;
  if (matches > 1) {
    throw new CorruptPersistedDataError(`basemap "${id}" is ambiguous: the stored document has ${matches} entries with this id`);
  }
}

function assertDocumentInvariants(next: readonly PersistedBasemap[], outgoing: readonly unknown[]): void {
  const conflicts = [
    ...findCollectionConflicts(outgoing),
    ...next.flatMap((basemap) => findLayerConflicts(basemap.layers).map((conflict) => `basemap "${basemap.id}": ${conflict}`)),
  ];
  if (conflicts.length > 0) {
    throw new CorruptPersistedDataError(`refusing to save the basemaps document, it violates its invariants: ${conflicts.join('; ')}`);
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
