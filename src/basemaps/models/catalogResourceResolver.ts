import { inject, injectable } from 'tsyringe';
import { z } from 'zod';
import type { Logger } from '@map-colonies/js-logger';
import { SourceType } from '@map-colonies/app-shared';
import type { CapabilityWMTS } from '@map-colonies/wmts-client';
import { SERVICES } from '@common/constants';
import { UpstreamServiceError, ValidationError } from '@common/errors';
import { RASTER_CATALOG_CLIENT, type IRasterCatalogClient } from '@src/clients/rasterCatalog/rasterCatalogClient';
import { MAP_SERVER_CAPABILITIES_CLIENT, type IMapServerCapabilitiesClient } from '@src/clients/mapServer/mapServerCapabilitiesClient';
import type { LayerRasterRecord } from './catalogTypes';
import {
  Status,
  ImageryProtocolType,
  type BasemapLayerInput,
  type BasemapLayerOutput,
  type BasemapLayerSourceInput,
  type BasemapLayerSourceOutput,
  type CatalogResourceLayerSource,
} from './types';

const WMTS_PROTOCOL = ImageryProtocolType.WMTS;
const wmtsLinkSchema = z.object({ protocol: z.literal(WMTS_PROTOCOL), name: z.string() }).passthrough();

function findWmtsLinkName(layer: LayerRasterRecord): string | undefined {
  const links: unknown = layer.links;
  if (!Array.isArray(links)) {
    return undefined;
  }
  for (const link of links) {
    const parsed = wmtsLinkSchema.safeParse(link);
    if (parsed.success) {
      return parsed.data.name;
    }
  }
  return undefined;
}

function describeCatalogLayers(layers: BasemapLayerInput[]): string {
  return layers
    .flatMap(({ id, source }) =>
      source.type === SourceType.CATALOG_RESOURCE
        ? [`layer "${id}" (productId "${source.uniqueness.productId}", productType "${source.uniqueness.productType}")`]
        : []
    )
    .join('; ');
}

@injectable()
export class CatalogResourceResolver {
  public constructor(
    @inject(RASTER_CATALOG_CLIENT) private readonly rasterCatalogClient: IRasterCatalogClient,
    @inject(MAP_SERVER_CAPABILITIES_CLIENT) private readonly mapServerClient: IMapServerCapabilitiesClient,
    @inject(SERVICES.LOGGER) private readonly logger: Logger
  ) {}

  public async resolveLayers(layers: BasemapLayerInput[], options: { strict?: boolean } = {}): Promise<BasemapLayerOutput[]> {
    const strict = options.strict === true;
    const records = await this.fetchRecords(layers, strict);
    const missing = layers.filter(({ source }) => records.get(source) === null);
    if (strict && missing.length > 0) {
      throw new ValidationError(`The following catalog resource layers do not exist in the raster catalog: ${describeCatalogLayers(missing)}`);
    }

    const hasWmtsRecord = [...records.values()].some((record) => record !== null && findWmtsLinkName(record) !== undefined);
    const capabilities = hasWmtsRecord ? await this.fetchCapabilities(layers, strict) : [];

    const resolved = layers.map(({ id, order, opacity, shouldBeUsedInModelDraping, source }) => ({
      id,
      order,
      opacity,
      shouldBeUsedInModelDraping,
      source: this.toOutputSource(source, records, capabilities),
    }));
    const unpublished = layers.filter((_, index) => resolved[index]?.source.status === Status.UNRESOLVED);
    if (strict && unpublished.length > 0) {
      throw new ValidationError(
        `The following catalog resource layers have no matching WMTS layer in MapProxy: ${describeCatalogLayers(unpublished)}`
      );
    }
    return resolved;
  }

  private async fetchRecords(layers: BasemapLayerInput[], strict: boolean): Promise<Map<BasemapLayerSourceInput, LayerRasterRecord | null>> {
    const sources = layers.map(({ source }) => source).filter((source) => source.type === SourceType.CATALOG_RESOURCE);
    const lookups = await this.rasterCatalogClient.resolveLayers(sources.map(({ uniqueness }) => uniqueness));

    const records = new Map<BasemapLayerSourceInput, LayerRasterRecord | null>();
    for (const [index, source] of sources.entries()) {
      const lookup = lookups[index];
      if (lookup?.status === 'rejected') {
        if (strict) {
          throw lookup.reason;
        }
        this.logger.warn({ msg: 'Raster Catalog lookup failed - catalog layer returned as unresolved', err: lookup.reason, ...source.uniqueness });
      }
      records.set(source, lookup?.status === 'fulfilled' ? lookup.value : null);
    }
    return records;
  }

  private async fetchCapabilities(layers: BasemapLayerInput[], strict: boolean): Promise<CapabilityWMTS[]> {
    try {
      return await this.mapServerClient.getCapabilities();
    } catch (error) {
      this.logger.warn({ msg: 'MapProxy capabilities unavailable - catalog layers cannot be resolved', err: error });
      if (strict) {
        const reason = error instanceof UpstreamServiceError ? error.message : 'MapProxy capabilities are unavailable';
        throw new UpstreamServiceError(`${reason}. The following catalog resource layers could not be verified: ${describeCatalogLayers(layers)}`, {
          cause: error,
          expose: true,
        });
      }
      return [];
    }
  }

  private toOutputSource(
    source: BasemapLayerSourceInput,
    records: Map<BasemapLayerSourceInput, LayerRasterRecord | null>,
    capabilities: CapabilityWMTS[]
  ): BasemapLayerSourceOutput {
    switch (source.type) {
      case SourceType.CATALOG_RESOURCE:
        return this.toCatalogResourceOutput(source, records.get(source) ?? null, capabilities);
      case SourceType.EXTERNAL:
        return { type: SourceType.EXTERNAL, status: Status.RESOLVED, details: source.details };
      default:
        throw new Error(`Persisted layer source has an unsupported type "${String((source as { type?: unknown }).type)}"`);
    }
  }

  private toCatalogResourceOutput(
    source: CatalogResourceLayerSource,
    layer: LayerRasterRecord | null,
    capabilities: CapabilityWMTS[]
  ): BasemapLayerSourceOutput {
    const reference = { type: SourceType.CATALOG_RESOURCE, domain: source.domain, uniqueness: source.uniqueness } as const;
    const unresolved: BasemapLayerSourceOutput = { ...reference, status: Status.UNRESOLVED, layer: null, capabilities: null };

    if (layer === null) {
      return unresolved;
    }
    const linkName = findWmtsLinkName(layer);
    if (linkName === undefined) {
      this.logger.warn({ msg: 'Catalog record has no WMTS link - returned as unresolved', ...source.uniqueness });
      return unresolved;
    }
    const capability = capabilities.find(({ id }) => id === linkName);
    if (capability === undefined) {
      this.logger.warn({ msg: 'No MapProxy capability matches the catalog record - returned as unresolved', linkName, ...source.uniqueness });
      return unresolved;
    }
    return { ...reference, status: Status.RESOLVED, layer, capabilities: capability };
  }
}
