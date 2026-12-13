import { inject, injectable } from 'tsyringe';
import type { Logger } from '@map-colonies/js-logger';
import type { Domain } from '@map-colonies/types';
import { CswClient, type IRequestExecutor } from '@map-colonies/csw-client';
import { mcCswFieldRules, transformRecordsToEntity } from '@map-colonies/csw-client/adapters';
import { PycswLayerCatalogRecord } from '@map-colonies/mc-model-types';
import { SERVICES } from '@common/constants';
import { UpstreamServiceError } from '@common/errors';
import type { IBasemapManagementEnv } from '@common/env';
import type { LayerRasterRecord } from '@src/basemaps/models/catalogTypes';
import type { RasterUniqueness } from '@src/basemaps/models/types';
import { createRedactor, getTokenInjection, withTokenQueryParam } from '../accessToken';
import type { IRasterCatalogClient } from './rasterCatalogClient';

const RASTER_TYPENAME = 'mc:MCRasterRecord';
const RASTER_OUTPUT_SCHEMA = 'http://schema.mapcolonies.com/raster';
const START_INDEX = 1;
const MAX_RECORDS = 2;

const PYCSW_KEYS = PycswLayerCatalogRecord.getPyCSWMappings();

function isValidRasterRecord(record: LayerRasterRecord): boolean {
  return typeof record.id === 'string' && record.id.length > 0 && Array.isArray(record.links);
}

function pickHighestVersion(records: LayerRasterRecord[]): LayerRasterRecord {
  return records.reduce((best, candidate) => {
    const bestVersion = Number(best.productVersion);
    const candidateVersion = Number(candidate.productVersion);
    return !Number.isNaN(candidateVersion) && (Number.isNaN(bestVersion) || candidateVersion > bestVersion) ? candidate : best;
  });
}

function describeError(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  return error.cause !== undefined ? `${String(error)}: ${describeError(error.cause)}` : String(error);
}

function extractRawRecords(response: unknown): Record<string, unknown>[] {
  const data = (response as Record<string, unknown> | undefined)?.[RASTER_TYPENAME];
  if (data === undefined) {
    return [];
  }
  return (Array.isArray(data) ? data : [data]) as Record<string, unknown>[];
}

@injectable()
export class HttpRasterCatalogClient implements IRasterCatalogClient {
  private readonly rasterCatalogUrl: string;
  private readonly requestExecutor: IRequestExecutor;
  private readonly redact: (value: string) => string;
  private cswClient: CswClient | undefined;

  public constructor(
    @inject(SERVICES.BASEMAP_MANAGEMENT_ENV) env: IBasemapManagementEnv,
    @inject(SERVICES.LOGGER) private readonly logger: Logger
  ) {
    this.rasterCatalogUrl = env.rasterCatalog.url;
    const { accessToken } = env;
    const injection = getTokenInjection(env.rasterCatalog.exposureType, accessToken);
    this.redact = createRedactor(injection, accessToken);
    const requestExecutor: IRequestExecutor = async (url, method, params) => {
      const { data, headers } = params as { data?: string; headers?: Record<string, string> };
      const requestUrl = injection === 'queryParam' && URL.canParse(url) ? withTokenQueryParam(url, accessToken) : url;
      // csw-client sets Content-Length itself (as the XML string's UTF-16 length, not its UTF-8 byte
      // length), which fetch's own body handling both gets right and requires to be absent - so drop it.
      const passthroughHeaders = Object.fromEntries(Object.entries(headers ?? {}).filter(([key]) => key.toLowerCase() !== 'content-length'));
      const requestHeaders =
        injection === 'header' ? { ...passthroughHeaders, [accessToken.attributeName]: accessToken.tokenValue } : passthroughHeaders;
      const response = await fetch(requestUrl, { method, headers: requestHeaders, body: data });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      return { data: await response.text() };
    };
    this.requestExecutor = requestExecutor;
  }

  public async resolveLayer(domain: Domain.RASTER, uniqueness: RasterUniqueness): Promise<LayerRasterRecord | null> {
    const logContext = { domain, productId: uniqueness.productId, productType: uniqueness.productType };

    let cswClient: CswClient;
    try {
      this.cswClient ??= new CswClient(this.rasterCatalogUrl, this.requestExecutor);
      cswClient = this.cswClient;
    } catch (error) {
      throw new UpstreamServiceError(`Raster PyCSW request failed: ${this.redact(describeError(error))}`);
    }

    const response: unknown = await cswClient
      .GetRecords(RASTER_OUTPUT_SCHEMA, START_INDEX, MAX_RECORDS, {
        filter: [
          { field: 'mc:productId', eq: uniqueness.productId },
          { field: 'mc:productType', eq: uniqueness.productType },
        ],
      })
      .catch((error: unknown) => {
        throw new UpstreamServiceError(`Raster PyCSW request failed: ${this.redact(describeError(error))}`);
      });

    const rawMatches = extractRawRecords(response);
    if (rawMatches.length === 0) {
      this.logger.debug({ msg: 'no raster catalog record matched productId/productType', ...logContext });
      return null;
    }

    let records: LayerRasterRecord[];
    try {
      records = transformRecordsToEntity<LayerRasterRecord>(rawMatches, PYCSW_KEYS, mcCswFieldRules);
    } catch (error) {
      this.logger.error({ msg: 'failed to map raster catalog record from PyCSW - returned as unresolved', err: String(error), ...logContext });
      return null;
    }

    const validRecords = records.filter(isValidRasterRecord);
    if (validRecords.length === 0) {
      this.logger.error({ msg: 'raster catalog record is missing required fields (id/links) - returned as unresolved', ...logContext });
      return null;
    }

    if (validRecords.length > 1) {
      this.logger.warn({
        msg: 'multiple raster catalog records matched productId/productType - selected the highest productVersion',
        matchedVersions: validRecords.map((record) => record.productVersion ?? null),
        ...logContext,
      });
    }

    return pickHighestVersion(validRecords);
  }
}
