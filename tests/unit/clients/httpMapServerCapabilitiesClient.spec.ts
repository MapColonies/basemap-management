import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inspect } from 'node:util';
import { jsLogger, type Logger } from '@map-colonies/js-logger';
import { describe, afterAll, afterEach, beforeAll, beforeEach, it, expect, vi } from 'vitest';
import { HttpMapServerCapabilitiesClient } from '@src/clients/mapServer/httpMapServerCapabilitiesClient';
import type { IBasemapManagementEnv } from '@src/common/env';

const TOKEN = 'test-secret-token';

function envWith(
  url: string,
  options: Partial<IBasemapManagementEnv['accessToken']> & { exposureType?: IBasemapManagementEnv['mapServer']['exposureType'] } = {}
): IBasemapManagementEnv {
  const { exposureType = 'ROUTE', ...accessToken } = options;
  return {
    configServer: { url: '', configName: 'basemaps', schemaId: 's' },
    rasterCatalog: { url: '', exposureType: 'SERVICE' },
    mapServer: { url, exposureType },
    accessToken: { attributeName: 'token', injectionType: 'queryParam', tokenValue: '', ...accessToken },
    uploadLimits: { maxSizeBytes: 1 },
    fallbackMode: false,
    fallback: { storagePath: '/tmp/basemaps.json', basemaps: [] },
  };
}

const logDir = mkdtempSync(path.join(tmpdir(), 'bmm-mapserver-logs-'));
let logFileIndex = 0;

async function capturingLogger(): Promise<{ logger: Logger; output: () => string }> {
  const file = path.join(logDir, `log-${logFileIndex++}.jsonl`);
  const logger = await jsLogger({ level: 'trace' }, file);
  return { logger, output: () => (existsSync(file) ? readFileSync(file, 'utf8') : '') };
}

const XML = `<Capabilities><Contents>
  <Layer>
    <ows:Identifier>a</ows:Identifier>
    <Style isDefault="true"><ows:Identifier>default</ows:Identifier></Style>
    <Format>image/png</Format>
    <TileMatrixSetLink><TileMatrixSet>webmercator</TileMatrixSet></TileMatrixSetLink>
    <ResourceURL format="image/png" resourceType="tile" template="https://mapproxy/wmts/a/{TileMatrix}.png"/>
  </Layer>
  <TileMatrixSet>
    <ows:Identifier>webmercator</ows:Identifier>
    <TileMatrix><ows:Identifier>0</ows:Identifier></TileMatrix>
  </TileMatrixSet>
</Contents></Capabilities>`;

describe('HttpMapServerCapabilitiesClient', () => {
  let server: http.Server;
  let baseUrl: string;
  let requestedPaths: string[];
  let responseStatus: number;
  let responseBody: string;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      requestedPaths.push(req.url ?? '');
      res.writeHead(responseStatus, { 'Content-Type': 'text/xml' });
      res.end(responseStatus === 200 ? responseBody : '');
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  beforeEach(() => {
    requestedPaths = [];
    responseStatus = 200;
    responseBody = XML;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(logDir, { recursive: true, force: true });
  });

  it.each([
    ['', '/wmts/1.0.0/WMTSCapabilities.xml'],
    ['/', '/wmts/1.0.0/WMTSCapabilities.xml'],
    ['/wmts/1.0.0/WMTSCapabilities.xml', '/wmts/1.0.0/WMTSCapabilities.xml'],
    ['/api/raster/v1', '/api/raster/v1/wmts/1.0.0/WMTSCapabilities.xml'],
  ])('should append the WMTS capabilities path to %s only when missing', async (urlSuffix, expectedPath) => {
    const client = new HttpMapServerCapabilitiesClient(envWith(`${baseUrl}${urlSuffix}`), await jsLogger({ enabled: false }));

    const capabilities = await client.getCapabilities();

    expect(requestedPaths).toEqual([expectedPath]);
    expect(capabilities.map((capability) => capability.id)).toEqual(['a']);
  });

  describe('access token (same rules as catalog-web-app-bff urlHandler)', () => {
    it('should add the token as a query parameter for a ROUTE with queryParam injection', async () => {
      const client = new HttpMapServerCapabilitiesClient(
        envWith(`${baseUrl}/api/raster/v1`, { tokenValue: TOKEN }),
        await jsLogger({ enabled: false })
      );

      await client.getCapabilities();

      expect(requestedPaths).toEqual([`/api/raster/v1/wmts/1.0.0/WMTSCapabilities.xml?token=${TOKEN}`]);
    });

    it('should use the configured attribute name and keep an existing query string', async () => {
      const client = new HttpMapServerCapabilitiesClient(
        envWith(`${baseUrl}/api/raster/v1?foo=bar`, { tokenValue: TOKEN, attributeName: 'access', injectionType: 'QUERYPARAM' }),
        await jsLogger({ enabled: false })
      );

      await client.getCapabilities();

      expect(requestedPaths).toEqual([`/api/raster/v1/wmts/1.0.0/WMTSCapabilities.xml?foo=bar&access=${TOKEN}`]);
    });

    it.each([
      ['a SERVICE exposure', { exposureType: 'SERVICE' as const, tokenValue: TOKEN }],
      ['header injection', { injectionType: 'header', tokenValue: TOKEN }],
      ['an empty token', { tokenValue: '' }],
    ])('should send no token for %s', async (_case, options) => {
      const client = new HttpMapServerCapabilitiesClient(envWith(baseUrl, options), await jsLogger({ enabled: false }));

      await client.getCapabilities();

      expect(requestedPaths).toEqual(['/wmts/1.0.0/WMTSCapabilities.xml']);
    });

    it.each([
      [503, 'Internal Server Error'],
      [401, 'unauthorized'],
    ])('should never expose the token in the thrown error or the logs when MapProxy answers %d', async (status, expectedLog) => {
      responseStatus = status;
      const { logger, output } = await capturingLogger();
      const client = new HttpMapServerCapabilitiesClient(envWith(baseUrl, { tokenValue: TOKEN }), logger);

      const error = (await client.getCapabilities().catch((err: unknown) => err)) as Error;

      expect(error).toMatchObject({
        statusCode: 502,
        message: 'MapProxy capabilities could not be retrieved',
        cause: { message: expect.stringContaining(`status code ${status}`) as unknown },
      });
      expect(inspect(error)).not.toContain(TOKEN);
      expect(requestedPaths).toEqual([`/wmts/1.0.0/WMTSCapabilities.xml?token=${TOKEN}`]);

      await vi.waitFor(() => expect(output()).toContain(expectedLog));

      expect(output()).not.toContain(TOKEN);
    });

    it('should never expose the token in the logs when MapProxy is unreachable', async () => {
      const { logger, output } = await capturingLogger();
      const client = new HttpMapServerCapabilitiesClient(envWith('http://127.0.0.1:1', { tokenValue: TOKEN }), logger);

      await expect(client.getCapabilities()).rejects.toMatchObject({
        statusCode: 502,
        cause: { message: expect.stringContaining('ECONNREFUSED') as unknown },
      });

      await vi.waitFor(() => expect(output()).toContain('Internal Server Error'));

      expect(output()).not.toContain(TOKEN);
    });
  });

  describe('timeout', () => {
    let stallingServer: http.Server;
    let stallingUrl: string;
    let stall: (res: http.ServerResponse) => void;
    let requestCount: number;

    beforeEach(async () => {
      requestCount = 0;
      stallingServer = http.createServer((_req, res) => {
        requestCount += 1;
        stall(res);
      });
      await new Promise<void>((resolve) => stallingServer.listen(0, '127.0.0.1', resolve));
      stallingUrl = `http://127.0.0.1:${(stallingServer.address() as AddressInfo).port}`;
    });

    afterEach(async () => {
      vi.restoreAllMocks();
      stallingServer.closeAllConnections();
      await new Promise<void>((resolve) => stallingServer.close(() => resolve()));
    });

    const stalls: [string, (res: http.ServerResponse) => void][] = [
      ['no response arrives', (): void => undefined],
      ['the response body stalls', (res): void => void res.writeHead(200).write('<Capabilities>')],
      [
        'the response body keeps arriving too slowly',
        (res): void => {
          const interval = setInterval(() => res.write(' '), 10);
          res.on('close', () => clearInterval(interval));
        },
      ],
    ];

    it.each(stalls)('should time out once, without retrying or exposing the token, when %s', async (_reason, stallResponse) => {
      stall = stallResponse;
      const timeout = AbortSignal.timeout.bind(AbortSignal);
      const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => timeout(500));
      const { logger, output } = await capturingLogger();
      const client = new HttpMapServerCapabilitiesClient(envWith(stallingUrl, { tokenValue: TOKEN }), logger);

      const error = (await client.getCapabilities().catch((err: unknown) => err)) as Error;

      expect(error).toMatchObject({ statusCode: 502, message: 'MapProxy capabilities request timed out after 8000 ms' });
      expect(timeoutSpy).toHaveBeenCalledExactlyOnceWith(8000);
      expect(requestCount).toBe(1);

      await vi.waitFor(() => expect(output()).toContain('canceled'));

      expect(`${error.stack}${output()}`).not.toContain(TOKEN);
    });

    it('should give every request its own time limit', async () => {
      stall = (res): void => void setTimeout(() => res.end(XML), 200);
      const expired = AbortSignal.abort();
      const timeout = AbortSignal.timeout.bind(AbortSignal);
      vi.spyOn(AbortSignal, 'timeout')
        .mockImplementationOnce((ms) => timeout(ms))
        .mockImplementationOnce(() => expired);
      const client = new HttpMapServerCapabilitiesClient(envWith(stallingUrl), await jsLogger({ enabled: false }));

      const results = await Promise.allSettled([client.getCapabilities(), client.getCapabilities()]);

      expect(results.map(({ status }) => status)).toEqual(['fulfilled', 'rejected']);
      await expect(client.getCapabilities()).resolves.toHaveLength(1);
    });
  });

  it.each([
    ['an empty body', '', 'MapProxy returned no usable WMTS capabilities'],
    ['an HTML page', '<html><body>Login</body></html>', 'MapProxy returned no usable WMTS capabilities'],
    ['an exception report', '<ExceptionReport><Exception/></ExceptionReport>', 'MapProxy returned no usable WMTS capabilities'],
    [
      'only invalid layers',
      '<Capabilities><Contents><Layer><ows:Identifier>a</ows:Identifier></Layer></Contents></Capabilities>',
      'MapProxy returned no usable WMTS capabilities',
    ],
    ['malformed XML', '<Capabilities><unclosed', 'MapProxy capabilities could not be retrieved'],
  ])('should fail as an upstream error on a successful response with %s', async (_case, body, message) => {
    responseBody = body;
    const client = new HttpMapServerCapabilitiesClient(envWith(baseUrl), await jsLogger({ enabled: false }));

    await expect(client.getCapabilities()).rejects.toMatchObject({ statusCode: 502, message });
  });

  it('should keep failing (not throwing at construction) when no URL is configured', async () => {
    const client = new HttpMapServerCapabilitiesClient(envWith(''), await jsLogger({ enabled: false }));

    await expect(client.getCapabilities()).rejects.toMatchObject({ statusCode: 502 });
  });
});
