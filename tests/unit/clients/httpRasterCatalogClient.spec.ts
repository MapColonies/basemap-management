/* eslint-disable @typescript-eslint/require-await */
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { jsLogger, type Logger } from '@map-colonies/js-logger';
import { describe, afterEach, beforeEach, it, expect, vi, type MockInstance } from 'vitest';
import { ProductType } from '@map-colonies/types';
import { HttpRasterCatalogClient } from '@src/clients/rasterCatalog/httpRasterCatalogClient';
import { RASTER_PRODUCT_TYPES, type RasterUniqueness } from '@src/basemaps/models/types';
import type { IBasemapManagementEnv } from '@src/common/env';

function envWith(url: string): IBasemapManagementEnv {
  return {
    configServer: { url: '', configName: 'basemaps', schemaId: 's' },
    rasterCatalog: { url, exposureType: 'SERVICE' },
    mapServer: { url: '', exposureType: 'SERVICE' },
    accessToken: { attributeName: 'token', injectionType: 'queryParam', tokenValue: '' },
    uploadLimits: { maxSizeBytes: 1 },
    fallbackMode: false,
    fallback: { storagePath: '/tmp/basemaps.json', basemaps: [] },
  };
}

function fakeLogger(): Logger {
  return { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as Logger;
}

const ORTHOPHOTO: RasterUniqueness = { productId: '12345', productType: ProductType.ORTHOPHOTO };
const RASTER_MAP: RasterUniqueness = { productId: '12345', productType: ProductType.RASTER_MAP };
const BATCH_SIZE = 15;

interface RecordOptions {
  id?: string;
  productId?: string;
  productType?: string;
  withLinks?: boolean;
  footprint?: string;
}

function rasterRecordXml({ id = 'record-1', productId = '12345', productType = 'Orthophoto', withLinks = true, footprint }: RecordOptions): string {
  return `<mc:MCRasterRecord>
    ${id.length > 0 ? `<mc:id>${id}</mc:id>` : ''}
    <mc:productId>${productId}</mc:productId>
    <mc:productVersion>1.0</mc:productVersion>
    <mc:productType>${productType}</mc:productType>
    ${footprint === undefined ? '' : `<mc:footprint>${footprint}</mc:footprint>`}
    ${withLinks ? `<mc:links scheme="WMTS" name="${productId}-${productType}" description="wmts link">https://mapproxy/wmts</mc:links>` : ''}
  </mc:MCRasterRecord>`;
}

function searchResultsXml(records: RecordOptions[], matched = records.length): string {
  return `<csw:GetRecordsResponse xmlns:csw="http://www.opengis.net/cat/csw/2.0.2" xmlns:mc="http://schema.mapcolonies.com/raster">
  <csw:SearchResults numberOfRecordsMatched="${matched}" numberOfRecordsReturned="${records.length}">${records.map(rasterRecordXml).join('')}</csw:SearchResults>
</csw:GetRecordsResponse>`;
}

function requestedIds(requestBody: string): string[] {
  return [...requestBody.matchAll(/Literal>([^<]*)</g)].map(([, literal]) => literal ?? '').filter((literal) => literal !== '');
}

type FetchMock = ReturnType<typeof vi.fn<typeof fetch>>;

function stubFetch(respond: (ids: string[]) => Response | Promise<Response>): FetchMock {
  const fetchMock = vi.fn<typeof fetch>(async (_url, init) => respond(requestedIds(init?.body as string)));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function matching(records: RecordOptions[], ids: string[]): RecordOptions[] {
  const wanted = new Set(ids.map((id) => id.toLowerCase()));
  return records.filter(({ productId = '12345' }) => wanted.has(productId.toLowerCase()));
}

function stubPycsw(records: RecordOptions[]): FetchMock {
  return stubFetch((ids) => new Response(searchResultsXml(matching(records, ids))));
}

function sentBatches(fetchMock: FetchMock): string[][] {
  return fetchMock.mock.calls.map(([, init]) => requestedIds(init?.body as string));
}

function identities(count: number): RasterUniqueness[] {
  return Array.from({ length: count }, (_, index) => ({ productId: `product_${index}`, productType: ProductType.ORTHOPHOTO }));
}

function recordsOf(uniqueness: RasterUniqueness[]): RecordOptions[] {
  return uniqueness.map(({ productId, productType }) => ({ id: `record-${productId}`, productId, productType }));
}

function resolvedIds(results: Awaited<ReturnType<HttpRasterCatalogClient['resolveLayers']>>): unknown[] {
  return results.map((result) => (result.status === 'fulfilled' ? (result.value?.id ?? null) : 'FAILED'));
}

describe('HttpRasterCatalogClient', () => {
  let logger: Logger;
  let client: HttpRasterCatalogClient;

  beforeEach(() => {
    logger = fakeLogger();
    client = new HttpRasterCatalogClient(envWith('http://pycsw'), logger);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('matching', () => {
    it('should resolve a single resource as a list of one, mapped to LayerRasterRecord', async () => {
      const fetchMock = stubPycsw([{}]);

      const results = await client.resolveLayers([ORTHOPHOTO]);

      expect(results).toEqual([
        {
          status: 'fulfilled',
          value: expect.objectContaining({
            id: 'record-1',
            productId: '12345',
            productVersion: '1.0',
            productType: 'Orthophoto',
            links: [expect.objectContaining({ protocol: 'WMTS', name: '12345-Orthophoto', url: 'https://mapproxy/wmts' })],
          }) as unknown,
        },
      ]);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('should send no request when there is nothing to resolve', async () => {
      const fetchMock = stubPycsw([]);

      await expect(client.resolveLayers([])).resolves.toEqual([]);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('should tell apart several product types that share a productId, with a single product id in a single request', async () => {
      const fetchMock = stubPycsw([
        { id: 'map', productType: 'RasterMap' },
        { id: 'ortho', productType: 'Orthophoto' },
      ]);

      const results = await client.resolveLayers([ORTHOPHOTO, RASTER_MAP, { ...ORTHOPHOTO, productType: ProductType.RASTER_AID }]);

      expect(resolvedIds(results)).toEqual(['ortho', 'map', null]);
      expect(sentBatches(fetchMock)).toEqual([['12345']]);
    });

    it('should deduplicate and match ignoring case', async () => {
      const fetchMock = stubPycsw([{ id: 'mixed', productId: 'Blue_Marble', productType: 'Orthophoto' }]);

      const results = await client.resolveLayers([
        { productId: 'BLUE_MARBLE', productType: 'ORTHOPHOTO' },
        { productId: 'blue_marble', productType: 'orthophoto' },
        { productId: 'Blue_Marble', productType: 'Orthophoto' },
      ]);

      expect(resolvedIds(results)).toEqual(['mixed', 'mixed', 'mixed']);
      expect(sentBatches(fetchMock)).toHaveLength(1);
      expect(sentBatches(fetchMock)[0]).toHaveLength(1);
    });

    it('should keep the input order whatever order the records come back in', async () => {
      const uniqueness = identities(5);
      stubPycsw(recordsOf(uniqueness).reverse());

      expect(resolvedIds(await client.resolveLayers(uniqueness))).toEqual(uniqueness.map(({ productId }) => `record-${productId}`));
    });

    it('should resolve null only for the resource that is missing from the catalog', async () => {
      stubPycsw([{}]);

      expect(resolvedIds(await client.resolveLayers([{ ...ORTHOPHOTO, productId: 'missing' }, ORTHOPHOTO]))).toEqual([null, 'record-1']);
    });

    it('should warn about unexpected duplicates and select the first valid one', async () => {
      stubPycsw([{ id: 'no-links', withLinks: false }, { id: 'first-valid' }, { id: 'second-valid' }]);

      expect(resolvedIds(await client.resolveLayers([ORTHOPHOTO]))).toEqual(['first-valid']);
      expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({ matchedCount: 3, productId: '12345' }));
    });

    it.each([
      ['has no links', { withLinks: false }],
      ['has no id', { id: '' }],
      ['cannot be mapped', { footprint: 'not-json' }],
    ])('should resolve null for a record that %s, without affecting the other records of the response', async (_reason, malformed) => {
      const fetchMock = stubPycsw([{ productId: 'broken', ...malformed }, {}]);

      expect(resolvedIds(await client.resolveLayers([{ ...ORTHOPHOTO, productId: 'broken' }, ORTHOPHOTO]))).toEqual([null, 'record-1']);
      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('batches', () => {
    it.each([
      [1, 1],
      [BATCH_SIZE, 1],
      [BATCH_SIZE + 1, 2],
      [30, 2],
      [31, 3],
    ])('should resolve %i distinct product ids with %i request(s)', async (count, requests) => {
      const uniqueness = identities(count);
      const fetchMock = stubPycsw(recordsOf(uniqueness));

      expect(resolvedIds(await client.resolveLayers(uniqueness))).toEqual(uniqueness.map(({ productId }) => `record-${productId}`));
      expect(fetchMock).toHaveBeenCalledTimes(requests);
      expect(sentBatches(fetchMock).flat()).toEqual(uniqueness.map(({ productId }) => productId));
    });

    it('should resolve 25 layers that share 12 resources with a single request', async () => {
      const shared = identities(12);
      const uniqueness = Array.from({ length: 25 }, (_, index) => shared[index % shared.length] ?? ORTHOPHOTO);
      const fetchMock = stubPycsw(recordsOf(shared));

      expect(resolvedIds(await client.resolveLayers(uniqueness))).toEqual(uniqueness.map(({ productId }) => `record-${productId}`));
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('should ask for as many records as the requested product ids can have', async () => {
      const fetchMock = stubPycsw([]);

      await client.resolveLayers(identities(3));

      expect(fetchMock.mock.calls[0]?.[1]?.body).toContain(`maxRecords="${3 * RASTER_PRODUCT_TYPES.length}"`);
    });

    it('should not cache anything between calls', async () => {
      const fetchMock = stubPycsw([{}]);

      await client.resolveLayers([ORTHOPHOTO]);
      await client.resolveLayers([ORTHOPHOTO]);

      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });

  describe('recovery', () => {
    const uniqueness = identities(BATCH_SIZE);
    const batchFailures: [string, () => Response][] = [
      ['HTTP 400', () => new Response('', { status: 400 })],
      ['HTTP 413', () => new Response('', { status: 413 })],
      ['HTTP 500', () => new Response('', { status: 500 })],
      ['a non-CSW body', () => new Response('<not-a-csw-response/>')],
      ['malformed XML', () => new Response('<csw:GetRecordsResponse>')],
      ['a response without a record count', () => new Response('<csw:GetRecordsResponse><csw:SearchResults/></csw:GetRecordsResponse>')],
      ['an incomplete response', () => new Response(searchResultsXml(recordsOf(uniqueness).slice(1), uniqueness.length))],
    ];

    it.each(batchFailures)('should look the product ids up individually when their batch fails with %s', async (_reason, failure) => {
      const fetchMock = stubFetch((ids) => (ids.length > 1 ? failure() : new Response(searchResultsXml(matching(recordsOf(uniqueness), ids)))));

      expect(resolvedIds(await client.resolveLayers(uniqueness))).toEqual(uniqueness.map(({ productId }) => `record-${productId}`));
      expect(fetchMock).toHaveBeenCalledTimes(1 + BATCH_SIZE);
      expect(logger.warn).toHaveBeenCalledTimes(1);
    });

    it.each(batchFailures)('should not repeat a lookup that is already individual when it fails with %s', async (_reason, failure) => {
      const fetchMock = stubFetch(() => failure());

      await expect(client.resolveLayers([ORTHOPHOTO])).resolves.toEqual([
        { status: 'rejected', reason: expect.objectContaining({ statusCode: 502 }) as unknown },
      ]);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('should count the returned records before validating them, so a malformed record is not an incomplete response', async () => {
      const fetchMock = stubPycsw([{ withLinks: false }, { productId: 'other' }]);

      await client.resolveLayers([ORTHOPHOTO, { ...ORTHOPHOTO, productId: 'other' }]);

      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('should fail only the resource that breaks its batch, leaving the other batches alone', async () => {
      const all = identities(31);
      const fetchMock = stubFetch((ids) =>
        ids.includes('product_3') ? new Response('', { status: 500 }) : new Response(searchResultsXml(matching(recordsOf(all), ids)))
      );

      const results = resolvedIds(await client.resolveLayers(all));

      expect(results[3]).toBe('FAILED');
      expect(results.filter((result) => result !== 'FAILED')).toHaveLength(30);
      expect(fetchMock).toHaveBeenCalledTimes(3 + BATCH_SIZE);
    });
  });

  describe('unavailable service', () => {
    const all = identities(20);

    it.each([401, 403, 502, 503, 504])('should not retry individually on HTTP %i', async (status) => {
      const fetchMock = stubFetch(() => new Response('', { status }));

      const results = await client.resolveLayers(all);

      expect(results.every((result) => result.status === 'rejected')).toBe(true);
      expect(results[0]).toMatchObject({ reason: { statusCode: 502, message: `Raster PyCSW request failed: Error: HTTP ${status}` } });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('should keep the results of the batches that succeeded', async () => {
      const fetchMock = stubFetch((ids) =>
        ids.includes('product_0') ? new Response('', { status: 503 }) : new Response(searchResultsXml(matching(recordsOf(all), ids)))
      );

      const results = resolvedIds(await client.resolveLayers(all));

      expect(results.slice(0, BATCH_SIZE)).toEqual(Array.from({ length: BATCH_SIZE }, () => 'FAILED'));
      expect(results.slice(BATCH_SIZE)).toEqual(all.slice(BATCH_SIZE).map(({ productId }) => `record-${productId}`));
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('should construct with an empty url and fail the lookup, not the construction', async () => {
      const fetchMock = stubPycsw([{}]);
      const unconfigured = new HttpRasterCatalogClient(envWith(''), logger);

      await expect(unconfigured.resolveLayers([])).resolves.toEqual([]);
      await expect(unconfigured.resolveLayers([ORTHOPHOTO])).resolves.toMatchObject([
        { status: 'rejected', reason: { statusCode: 502, message: expect.stringContaining('CSW server URL is missing!') as unknown } },
      ]);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('over real HTTP (isolated server)', () => {
    let server: http.Server;
    let respond: (ids: string[], res: http.ServerResponse, bodyBytes: number) => void;
    let requestCount: number;
    let httpClient: HttpRasterCatalogClient;

    beforeEach(async () => {
      requestCount = 0;
      server = http.createServer((req, res) => {
        requestCount += 1;
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', () => {
          const body = Buffer.concat(chunks);
          respond(requestedIds(body.toString()), res, body.length);
        });
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      httpClient = new HttpRasterCatalogClient(envWith(`http://127.0.0.1:${(server.address() as AddressInfo).port}`), logger);
    });

    afterEach(async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    function shortenTimeout(): MockInstance<typeof AbortSignal.timeout> {
      const timeout = AbortSignal.timeout.bind(AbortSignal);
      return vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => timeout(100));
    }

    const stalls: [string, (res: http.ServerResponse) => void][] = [
      ['no response arrives', (): void => undefined],
      ['the response body stalls', (res): void => void res.writeHead(200).write('<csw:GetRecordsResponse')],
    ];

    it.each(stalls)('should time out without retrying when %s', async (_reason, stall) => {
      const timeoutSpy = shortenTimeout();
      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      respond = (_ids, res): void => stall(res);

      const results = await httpClient.resolveLayers(identities(20));

      expect(results).toHaveLength(20);
      expect(results.every((result) => result.status === 'rejected')).toBe(true);
      expect(results[0]).toMatchObject({ reason: { statusCode: 502, message: expect.stringContaining('TimeoutError') as unknown } });
      expect(timeoutSpy).toHaveBeenCalledWith(8000);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it('should not retry when the connection is reset', async () => {
      respond = (_ids, res): void => void res.destroy();

      const results = await httpClient.resolveLayers(identities(3));

      expect(results.every((result) => result.status === 'rejected')).toBe(true);
      expect(requestCount).toBe(1);
    });

    it('should recover from a request body that the server rejects as too large', async () => {
      const uniqueness = identities(BATCH_SIZE).map((identity) => ({ ...identity, productId: identity.productId.padEnd(200, 'x') }));
      const maxBodyBytes = 4500;
      respond = (ids, res, bodyBytes): void => {
        res.statusCode = bodyBytes > maxBodyBytes ? 413 : 200;
        res.end(bodyBytes > maxBodyBytes ? '' : searchResultsXml(matching(recordsOf(uniqueness), ids)));
      };

      expect(resolvedIds(await httpClient.resolveLayers(uniqueness))).toEqual(uniqueness.map(({ productId }) => `record-${productId}`));
      expect(requestCount).toBe(1 + BATCH_SIZE);
    });

    it('should fit a full batch of 100-character product ids within the measured size limit', async () => {
      const uniqueness = identities(BATCH_SIZE).map((identity) => ({ ...identity, productId: identity.productId.padEnd(100, 'x') }));
      let sentBytes = 0;
      respond = (ids, res, bodyBytes): void => {
        sentBytes = bodyBytes;
        res.end(searchResultsXml(matching(recordsOf(uniqueness), ids)));
      };

      await httpClient.resolveLayers(uniqueness);

      expect(sentBytes).toBeLessThan(4500);
      expect(requestCount).toBe(1);
    });
  });

  describe('access token (same rules as catalog-web-app-bff requestHandlerWithToken)', () => {
    const TOKEN = 'pycsw-secret-token';

    function envWithToken(
      injectionType: string,
      exposureType: IBasemapManagementEnv['rasterCatalog']['exposureType'] = 'ROUTE',
      url = 'http://pycsw/api/raster/v1'
    ): IBasemapManagementEnv {
      const env = envWith(url);
      return { ...env, rasterCatalog: { url, exposureType }, accessToken: { attributeName: 'token', injectionType, tokenValue: TOKEN } };
    }

    it('should add the token as a query parameter for a ROUTE with queryParam injection', async () => {
      const fetchMock = stubPycsw([{}]);
      const client = new HttpRasterCatalogClient(envWithToken('queryParam'), await jsLogger({ enabled: false }));

      await client.resolveLayers([ORTHOPHOTO]);

      const [url, requestInit] = fetchMock.mock.calls[0] as [string, RequestInit];

      expect(url).toBe(`http://pycsw/api/raster/v1?token=${TOKEN}`);
      expect(JSON.stringify(requestInit.headers ?? {})).not.toContain(TOKEN);
    });

    it('should add the token as a header for a ROUTE with header injection', async () => {
      const fetchMock = stubPycsw([{}]);
      const client = new HttpRasterCatalogClient(envWithToken('header'), await jsLogger({ enabled: false }));

      await client.resolveLayers([ORTHOPHOTO]);

      const [url, requestInit] = fetchMock.mock.calls[0] as [string, RequestInit];

      expect(url).toBe('http://pycsw/api/raster/v1');
      expect(requestInit.headers).toMatchObject({ token: TOKEN });
    });

    it('should send no token to a SERVICE-exposed catalog', async () => {
      const fetchMock = stubPycsw([{}]);
      const client = new HttpRasterCatalogClient(envWithToken('queryParam', 'SERVICE'), await jsLogger({ enabled: false }));

      await client.resolveLayers([ORTHOPHOTO]);

      const [url, requestInit] = fetchMock.mock.calls[0] as [string, RequestInit];

      expect(url).toBe('http://pycsw/api/raster/v1');
      expect(JSON.stringify(requestInit.headers ?? {})).not.toContain(TOKEN);
    });

    it('should never expose the token in the failure or in the logs', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) => {
          throw new TypeError(`fetch failed for ${url}`);
        })
      );
      const logger = fakeLogger();
      const client = new HttpRasterCatalogClient(envWithToken('queryParam'), logger);

      const [result] = await client.resolveLayers([ORTHOPHOTO]);
      const error = (result as PromiseRejectedResult).reason as Error;

      expect(error.message).toMatch(/Raster PyCSW request failed/);
      expect(error.message).not.toContain(TOKEN);

      const [logged] = vi.mocked(logger.warn).mock.calls[0] as unknown as [{ err: Error }];

      expect(`${logged.err.message}${logged.err.stack}`).not.toContain(TOKEN);
    });
  });
});
