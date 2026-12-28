import { StatusCodes } from 'http-status-codes';
import { inject, injectable } from 'tsyringe';
import type { Logger } from '@map-colonies/js-logger';
import { CswClient, type IRequestExecutor } from '@map-colonies/csw-client';
import { mcCswFieldRules, transformRecordsToEntity } from '@map-colonies/csw-client/adapters';
import { PycswLayerCatalogRecord } from '@map-colonies/mc-model-types';
import { SERVICES } from '@common/constants';
import { UpstreamServiceError } from '@common/errors';
import type { IBasemapManagementEnv } from '@common/env';
import type { LayerRasterRecord } from '@src/basemaps/models/catalogTypes';
import { RASTER_PRODUCT_TYPES, type RasterUniqueness } from '@src/basemaps/models/types';
import { createRedactor, getTokenInjection, withTokenQueryParam } from '../accessToken';
import type { IRasterCatalogClient } from './rasterCatalogClient';

const RASTER_TYPENAME = 'mc:MCRasterRecord';
const RASTER_OUTPUT_SCHEMA = 'http://schema.mapcolonies.com/raster';
const START_INDEX = 1;
const BATCH_SIZE = 15;
const REQUEST_TIMEOUT_MS = 8000;
const UNAVAILABLE_STATUSES: readonly number[] = [
  StatusCodes.UNAUTHORIZED,
  StatusCodes.FORBIDDEN,
  StatusCodes.BAD_GATEWAY,
  StatusCodes.SERVICE_UNAVAILABLE,
  StatusCodes.GATEWAY_TIMEOUT,
];

const PYCSW_KEYS = PycswLayerCatalogRecord.getPyCSWMappings();

type RawRecord = Record<string, unknown>;

class RasterCatalogUnavailableError extends UpstreamServiceError {}

function isValidRasterRecord(record: LayerRasterRecord): boolean {
  return typeof record.id === 'string' && record.id.length > 0 && Array.isArray(record.links);
}

function describeError(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  return error.cause !== undefined ? `${String(error)}: ${describeError(error.cause)}` : String(error);
}

function extractRawRecords(response: unknown): RawRecord[] {
  const data = (response as RawRecord | undefined)?.[RASTER_TYPENAME];
  if (data === undefined) {
    return [];
  }
  return (Array.isArray(data) ? data : [data]) as RawRecord[];
}

function extractMatchedCount(response: unknown): number {
  return Number((response as { $?: { numberOfRecordsMatched?: string } } | undefined)?.$?.numberOfRecordsMatched);
}

function isSameIgnoringCase(rawValue: unknown, value: string): boolean {
  return String(rawValue).toLowerCase() === value.toLowerCase();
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
      let status: number;
      try {
        const response = await fetch(requestUrl, {
          method,
          headers: requestHeaders,
          body: data,
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if (response.ok) {
          return { data: await response.text() };
        }
        status = response.status;
      } catch (error) {
        throw new RasterCatalogUnavailableError(this.describeFailure(error));
      }
      const failure = this.describeFailure(new Error(`HTTP ${status}`));
      throw UNAVAILABLE_STATUSES.includes(status) ? new RasterCatalogUnavailableError(failure) : new UpstreamServiceError(failure);
    };
    this.requestExecutor = requestExecutor;
  }

  public async resolveLayers(uniqueness: RasterUniqueness[]): Promise<PromiseSettledResult<LayerRasterRecord | null>[]> {
    const productIds = [...new Map(uniqueness.map(({ productId }) => [productId.toLowerCase(), productId])).values()];
    const lookups = new Map<string, Promise<RawRecord[]>>();

    for (let start = 0; start < productIds.length; start += BATCH_SIZE) {
      const batchIds = productIds.slice(start, start + BATCH_SIZE);
      const batch = this.fetchRecords(batchIds);
      for (const productId of batchIds) {
        const lookup = batch.catch(async (error: unknown) => {
          if (error instanceof RasterCatalogUnavailableError || batchIds.length === 1) {
            throw error;
          }
          return this.fetchRecords([productId]);
        });
        lookups.set(productId.toLowerCase(), lookup);
      }
    }

    return Promise.allSettled(
      uniqueness.map(async (identity) => this.selectRecord((await lookups.get(identity.productId.toLowerCase())) ?? [], identity))
    );
  }

  private async fetchRecords(productIds: string[]): Promise<RawRecord[]> {
    try {
      this.cswClient ??= new CswClient(this.rasterCatalogUrl, this.requestExecutor);
      const maxRecords = productIds.length * RASTER_PRODUCT_TYPES.length;
      const response: unknown = await this.cswClient.GetRecords(RASTER_OUTPUT_SCHEMA, START_INDEX, maxRecords, {
        filter: productIds.map((productId) => ({ field: 'mc:productId', eq: productId, or: true })),
      });

      const records = extractRawRecords(response);
      const matchedCount = extractMatchedCount(response);
      if (Number.isNaN(matchedCount) || records.length < matchedCount) {
        throw new Error(`Incomplete response, ${records.length} records returned out of ${matchedCount} matched`);
      }
      return records;
    } catch (error) {
      const failure = error instanceof UpstreamServiceError ? error : new UpstreamServiceError(this.describeFailure(error));
      this.logger.warn({ msg: 'Raster catalog query failed', err: failure, productIds });
      throw failure;
    }
  }

  private selectRecord(rawRecords: RawRecord[], { productId, productType }: RasterUniqueness): LayerRasterRecord | null {
    const logContext = { productId, productType };
    const matches = rawRecords.filter(
      (record) => isSameIgnoringCase(record['mc:productId'], productId) && isSameIgnoringCase(record['mc:productType'], productType)
    );
    if (matches.length === 0) {
      this.logger.debug({ msg: 'No raster catalog record matched productId/productType', ...logContext });
      return null;
    }
    if (matches.length > 1) {
      this.logger.warn({
        msg: 'Multiple raster catalog records matched productId/productType - selected the first valid one',
        matchedCount: matches.length,
        ...logContext,
      });
    }

    for (const match of matches) {
      try {
        const record = transformRecordsToEntity<LayerRasterRecord>([match], PYCSW_KEYS, mcCswFieldRules).find(isValidRasterRecord);
        if (record !== undefined) {
          return record;
        }
        this.logger.error({ msg: 'Raster catalog record is missing required fields (id/links)', ...logContext });
      } catch (error) {
        this.logger.error({ msg: 'Failed to map raster catalog record from PyCSW', err: String(error), ...logContext });
      }
    }
    return null;
  }

  private describeFailure(error: unknown): string {
    return `Raster PyCSW request failed: ${this.redact(describeError(error))}`;
  }
}
