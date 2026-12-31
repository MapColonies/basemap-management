import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { jsLogger } from '@map-colonies/js-logger';
import { describe, beforeAll, beforeEach, afterAll, afterEach, it, expect, vi } from 'vitest';
import { trace } from '@opentelemetry/api';
import request from 'supertest';
import type { Application } from 'express';
import { Domain, ProductType } from '@map-colonies/types';
import { SourceType } from '@map-colonies/app-shared';
import { getApp } from '@src/app';
import { SERVICES } from '@common/constants';
import { getConfig, initConfig } from '@src/common/config';
import { getBasemapManagementEnv } from '@common/env';
import { CONFIG_SERVER_CLIENT, type IConfigServerClient } from '@src/clients/configServer/configServerClient';
import { InMemoryConfigServerClient } from '@src/clients/configServer/inMemoryConfigServerClient';
import { FileConfigServerClient } from '@src/clients/configServer/fileConfigServerClient';
import { writeBasemapPackage } from '@src/basemaps/packaging/basemapPackageWriter';
import { Status, type Basemap, type BasemapLayerInput, type BasemapWriteInput, type PersistedBasemap } from '@src/basemaps/models/types';
import { buildImageBuffer } from '@tests/helpers/imageBuffers';

const RESOURCE_COUNT = 40;
const PRODUCT_IDS = Array.from({ length: RESOURCE_COUNT }, (_, index) => `Product_${index}`);

function catalogLayer(productId: string, order: number, productType: string = ProductType.ORTHOPHOTO): BasemapLayerInput {
  return {
    id: `layer-${order}`,
    order,
    opacity: 1,
    source: { type: SourceType.CATALOG_RESOURCE, domain: Domain.RASTER, uniqueness: { productId, productType } },
  };
}

function externalLayer(name: string, order: number): BasemapLayerInput {
  return {
    id: `layer-${order}`,
    order,
    opacity: 1,
    source: { type: SourceType.EXTERNAL, details: { protocol: 'XYZ', name, url: `https://tiles.example.com/${name}/{z}/{x}/{y}.png` } },
  };
}

function basemapOf(index: number, layers: BasemapLayerInput[]): PersistedBasemap {
  return {
    id: `basemap-${index}`,
    name: `Basemap ${index}`,
    thumbnail: { url: 'https://example.com/thumb.png' },
    isCurrent: index === 0,
    isForPreview: index === 0,
    layers,
  };
}

function writeInput(layers: BasemapLayerInput[]): BasemapWriteInput {
  return { name: 'Written', thumbnail: { url: 'https://example.com/thumb.png' }, isCurrent: false, isForPreview: false, layers };
}

function typicalCollection(distinctCount: number): PersistedBasemap[] {
  return Array.from({ length: 10 }, (_, index) =>
    basemapOf(index, [
      catalogLayer(PRODUCT_IDS[(index * 2) % distinctCount]!, 0),
      externalLayer(`external-${index}`, 1),
      catalogLayer(PRODUCT_IDS[(index * 2 + 1) % distinctCount]!.toUpperCase(), 2),
    ])
  );
}

function pycswXml(ids: string[]): string {
  const wanted = new Set(ids.map((id) => id.toLowerCase()));
  const records = PRODUCT_IDS.filter((id) => wanted.has(id.toLowerCase())).map(
    (id) => `<mc:MCRasterRecord>
      <mc:id>record-${id}</mc:id><mc:productId>${id}</mc:productId><mc:productType>Orthophoto</mc:productType>
      <mc:links scheme="WMTS" name="${id}-Orthophoto" description="">https://mapproxy.test/wmts</mc:links>
    </mc:MCRasterRecord>`
  );
  return `<csw:GetRecordsResponse xmlns:csw="http://www.opengis.net/cat/csw/2.0.2" xmlns:mc="http://schema.mapcolonies.com/raster">
    <csw:SearchResults numberOfRecordsMatched="${records.length}" numberOfRecordsReturned="${records.length}">${records.join('')}</csw:SearchResults>
  </csw:GetRecordsResponse>`;
}

const CAPABILITIES_XML = `<Capabilities><Contents>${PRODUCT_IDS.map(
  (id) => `<Layer>
    <ows:Identifier>${id}-Orthophoto</ows:Identifier>
    <Style isDefault="true"><ows:Identifier>default</ows:Identifier></Style>
    <Format>image/png</Format>
    <TileMatrixSetLink><TileMatrixSet>WorldCRS84</TileMatrixSet></TileMatrixSetLink>
    <ResourceURL format="image/png" resourceType="tile" template="https://mapproxy.test/${id}/{TileMatrix}/{TileCol}/{TileRow}.png"/>
  </Layer>`
).join('')}
  <TileMatrixSet><ows:Identifier>WorldCRS84</ows:Identifier><TileMatrix><ows:Identifier>00</ows:Identifier></TileMatrix></TileMatrixSet>
</Contents></Capabilities>`;

async function startServer(respond: (body: string, res: http.ServerResponse) => void): Promise<[http.Server, string]> {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk: Buffer) => (body += chunk.toString()));
    req.on('end', () => respond(body, res));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return [server, `http://127.0.0.1:${(server.address() as AddressInfo).port}`];
}

describe.each(['regular', 'fallback'] as const)('catalog resolution in %s mode', (mode) => {
  let pycsw: http.Server;
  let pycswUrl: string;
  let pycswBatches: string[][];
  let pycswStatus: (ids: string[]) => number;
  let mapProxy: http.Server;
  let mapProxyUrl: string;
  let mapProxyRequests: number;
  let respondFromMapProxy: (res: http.ServerResponse) => void;
  let tempDir: string;
  let configServerClient: IConfigServerClient;

  beforeAll(async () => {
    await initConfig();
    [pycsw, pycswUrl] = await startServer((body, res) => {
      const ids = [...body.matchAll(/Literal>([^<]*)</g)].map(([, literal]) => literal ?? '').filter((literal) => literal !== '');
      pycswBatches.push(ids);
      res.statusCode = pycswStatus(ids);
      res.end(res.statusCode === 200 ? pycswXml(ids) : '');
    });
    [mapProxy, mapProxyUrl] = await startServer((_body, res) => {
      mapProxyRequests += 1;
      respondFromMapProxy(res);
    });
  });

  beforeEach(() => {
    pycswBatches = [];
    pycswStatus = (): number => 200;
    mapProxyRequests = 0;
    respondFromMapProxy = (res): void => void res.end(CAPABILITIES_XML);
    tempDir = mkdtempSync(path.join(tmpdir(), 'bmm-resolution-'));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    mapProxy.closeAllConnections();
    rmSync(tempDir, { recursive: true, force: true });
  });

  afterAll(async () => {
    await Promise.all([pycsw, mapProxy].map(async (server) => new Promise((resolve) => server.close(resolve))));
  });

  async function start(basemaps: PersistedBasemap[], rasterCatalogUrl = pycswUrl): Promise<Application> {
    const logger = await jsLogger({ enabled: false });
    if (mode === 'fallback') {
      configServerClient = new FileConfigServerClient(path.join(tempDir, 'basemaps.json'), basemaps, logger);
    } else {
      configServerClient = new InMemoryConfigServerClient();
      const { version } = await configServerClient.getLatest();
      await configServerClient.save({ basemaps }, version);
    }
    const env = {
      ...getBasemapManagementEnv(getConfig()),
      rasterCatalog: { url: rasterCatalogUrl, exposureType: 'SERVICE' },
      mapServer: { url: mapProxyUrl, exposureType: 'SERVICE' },
    };
    const [app] = await getApp({
      override: [
        { token: SERVICES.LOGGER, provider: { useValue: logger } },
        { token: SERVICES.TRACER, provider: { useValue: trace.getTracer('testTracer') } },
        { token: SERVICES.BASEMAP_MANAGEMENT_ENV, provider: { useValue: env } },
        { token: CONFIG_SERVER_CLIENT, provider: { useValue: configServerClient } },
      ],
      useChild: true,
    });
    return app;
  }

  async function storedBasemaps(): Promise<unknown[]> {
    return (await configServerClient.getLatest()).document.basemaps;
  }

  function statuses(basemaps: Basemap[]): string[] {
    return basemaps.flatMap(({ layers }) => layers.map(({ source }) => source.status));
  }

  it.each([
    [6, 1],
    [15, 1],
    [20, 2],
  ])('should list 10 basemaps that reference %i distinct product ids with %i PyCSW request(s)', async (distinctCount, requests) => {
    const collection = typicalCollection(distinctCount);
    const app = await start(collection);

    const response = await request(app).get('/basemaps');
    const basemaps = response.body as Basemap[];

    expect(response.status).toBe(200);
    expect(response).toSatisfyApiSpec();
    expect(statuses(basemaps).every((status) => status === Status.RESOLVED)).toBe(true);
    expect(
      basemaps.map(({ id, layers }) => ({ id, layers: layers.map(({ source }) => ('uniqueness' in source ? source.uniqueness : source.details)) }))
    ).toEqual(
      collection.map(({ id, layers }) => ({ id, layers: layers.map(({ source }) => ('uniqueness' in source ? source.uniqueness : source.details)) }))
    );
    expect(pycswBatches).toHaveLength(requests);
    expect(mapProxyRequests).toBe(1);
  });

  it('should send one PyCSW and one MapProxy request for each of get by id, create, update and import validation', async () => {
    const [first, ...rest] = typicalCollection(20);
    const app = await start([first!, ...rest]);
    const layers = [catalogLayer('Product_30', 0), catalogLayer('Product_31', 1), externalLayer('new', 2)];
    const archive = await writeBasemapPackage({ ...writeInput(layers), thumbnail: { file: 'thumbnail.png' } }, buildImageBuffer());

    const operations = [
      async (): Promise<request.Response> => request(app).get(`/basemaps/${first!.id}`),
      async (): Promise<request.Response> => request(app).post('/basemaps').send(writeInput(layers)),
      async (): Promise<request.Response> =>
        request(app)
          .put(`/basemaps/${first!.id}`)
          .send(writeInput([...layers, catalogLayer('Product_32', 3)])),
      async (): Promise<request.Response> => request(app).post('/basemaps/import/validate').attach('package', archive, 'basemap.zip'),
    ];
    for (const operation of operations) {
      pycswBatches = [];
      mapProxyRequests = 0;

      const response = await operation();

      expect(response.status).toBeLessThan(300);
      expect(response).toSatisfyApiSpec();
      expect(statuses([response.body as Basemap]).every((status) => status === Status.RESOLVED)).toBe(true);
      expect(pycswBatches).toHaveLength(1);
      expect(mapProxyRequests).toBe(1);
    }
  });

  it('should send no request for external-only operations, even without a PyCSW url', async () => {
    const app = await start([basemapOf(0, [externalLayer('only', 0)])], '');

    const list = await request(app).get('/basemaps');
    const created = await request(app)
      .post('/basemaps')
      .send(writeInput([externalLayer('created', 0)]));
    const updated = await request(app)
      .put(`/basemaps/${(created.body as Basemap).id}`)
      .send(writeInput([externalLayer('updated', 0)]));
    const removed = await request(app).delete(`/basemaps/${(updated.body as Basemap).id}`);

    expect([list.status, created.status, updated.status, removed.status]).toEqual([200, 201, 200, 204]);
    expect(statuses(list.body as Basemap[])).toEqual([Status.RESOLVED]);
    expect(pycswBatches).toEqual([]);
    expect(mapProxyRequests).toBe(0);
  });

  it.each([
    ['has no url', '', 0],
    ['is unavailable', undefined, 1],
  ])('should start and keep serving external layers when PyCSW %s, but refuse catalog writes', async (_reason, url, requestsPerOperation) => {
    pycswStatus = (): number => 503;
    const app = await start([basemapOf(0, [catalogLayer('Product_1', 0), externalLayer('kept', 1), catalogLayer('Product_2', 2)])], url);
    const before = structuredClone(await storedBasemaps());

    const list = await request(app).get('/basemaps');

    expect(list.status).toBe(200);
    expect(list).toSatisfyApiSpec();
    expect(statuses(list.body as Basemap[])).toEqual([Status.UNRESOLVED, Status.RESOLVED, Status.UNRESOLVED]);
    expect(pycswBatches).toHaveLength(requestsPerOperation);

    const created = await request(app)
      .post('/basemaps')
      .send(writeInput([catalogLayer('Product_1', 0), externalLayer('x', 1)]));

    expect(created.status).toBe(502);
    await expect(storedBasemaps()).resolves.toEqual(before);
  });

  it('should keep every resource but the one that breaks its batch on read, and save nothing on write', async () => {
    const layers = [catalogLayer('Product_1', 0), catalogLayer('Product_2', 1), externalLayer('kept', 2), catalogLayer('Product_3', 3)];
    pycswStatus = (ids): number => (ids.includes('Product_2') ? 500 : 200);
    const app = await start([basemapOf(0, layers)]);
    const before = structuredClone(await storedBasemaps());

    const read = await request(app).get('/basemaps/basemap-0');

    expect(statuses([read.body as Basemap])).toEqual([Status.RESOLVED, Status.UNRESOLVED, Status.RESOLVED, Status.RESOLVED]);
    expect(pycswBatches).toEqual([['Product_1', 'Product_2', 'Product_3'], ['Product_1'], ['Product_2'], ['Product_3']]);

    const updated = await request(app)
      .put('/basemaps/basemap-0')
      .send(writeInput([...layers, externalLayer('added', 4)]));

    expect(updated.status).toBe(502);
    await expect(storedBasemaps()).resolves.toEqual(before);
  });

  it.each<[string, (res: http.ServerResponse) => void, string]>([
    ['times out', (): void => undefined, 'MapProxy capabilities request timed out after 8000 ms'],
    ['answers 503', (res): void => void res.writeHead(503).end(), 'MapProxy capabilities could not be retrieved'],
    ['drops the connection', (res): void => void res.destroy(), 'MapProxy capabilities could not be retrieved'],
    ['answers with an HTML page', (res): void => void res.end('<html></html>'), 'MapProxy returned no usable WMTS capabilities'],
  ])('should leave only catalog layers unresolved when MapProxy %s, and refuse to save them until it recovers', async (_case, fail, reason) => {
    respondFromMapProxy = fail;
    vi.stubEnv('NODE_ENV', 'production');
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => timeout(1000));
    const app = await start([basemapOf(0, [catalogLayer('Product_1', 0), externalLayer('kept', 1), catalogLayer('missing', 2)])]);
    const before = structuredClone(await storedBasemaps());

    const list = await request(app).get('/basemaps');

    expect(list.status).toBe(200);
    expect(statuses(list.body as Basemap[])).toEqual([Status.UNRESOLVED, Status.RESOLVED, Status.UNRESOLVED]);
    expect(mapProxyRequests).toBe(1);

    const input = writeInput([catalogLayer('Product_1', 0), externalLayer('x', 1)]);
    const expectedBody = {
      message: `${reason}. The following catalog resource layers could not be verified: layer "layer-0" (productId "Product_1", productType "Orthophoto")`,
    };
    for (const refused of [await request(app).post('/basemaps').send(input), await request(app).put('/basemaps/basemap-0').send(input)]) {
      expect(refused.status).toBe(502);
      expect(refused).toSatisfyApiSpec();
      expect(refused.body).toEqual(expectedBody);
    }

    await expect(storedBasemaps()).resolves.toEqual(before);

    mapProxyRequests = 0;
    const externalOnly = await request(app)
      .post('/basemaps')
      .send(writeInput([externalLayer('x', 0)]));

    expect(externalOnly.status).toBe(201);
    expect(mapProxyRequests).toBe(0);

    respondFromMapProxy = (res): void => void res.end(CAPABILITIES_XML);
    const retried = await request(app).post('/basemaps').send(input);

    expect(retried.status).toBe(201);
    expect(statuses([retried.body as Basemap])).toEqual([Status.RESOLVED, Status.RESOLVED]);
  });

  it('should refuse with 400 a layer missing from the raster catalog, and one missing from valid MapProxy capabilities', async () => {
    respondFromMapProxy = (res): void => void res.end(CAPABILITIES_XML.replace('Product_1-Orthophoto', 'renamed'));
    const app = await start([]);

    const missing = await request(app)
      .post('/basemaps')
      .send(writeInput([catalogLayer('unknown', 0)]));

    expect(missing.status).toBe(400);
    expect((missing.body as { message: string }).message).toContain('do not exist in the raster catalog: layer "layer-0"');
    expect(mapProxyRequests).toBe(0);

    const unpublished = await request(app)
      .post('/basemaps')
      .send(writeInput([catalogLayer('Product_1', 0), catalogLayer('Product_2', 1)]));

    expect(unpublished.status).toBe(400);
    expect((unpublished.body as { message: string }).message).toBe(
      'The following catalog resource layers have no matching WMTS layer in MapProxy: layer "layer-0" (productId "Product_1", productType "Orthophoto")'
    );
    await expect(storedBasemaps()).resolves.toEqual([]);
  });

  it('should still write when the failed batch is fully recovered by individual lookups', async () => {
    pycswStatus = (ids): number => (ids.length > 1 ? 413 : 200);
    const app = await start([]);

    const created = await request(app)
      .post('/basemaps')
      .send(writeInput([catalogLayer('Product_1', 0), catalogLayer('Product_2', 1)]));

    expect(created.status).toBe(201);
    expect(statuses([created.body as Basemap])).toEqual([Status.RESOLVED, Status.RESOLVED]);
    expect(pycswBatches).toHaveLength(3);
  });
});
