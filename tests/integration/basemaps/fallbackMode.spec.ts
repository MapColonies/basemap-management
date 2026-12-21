import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import jsZip from 'jszip';
import { jsLogger } from '@map-colonies/js-logger';
import { describe, beforeEach, afterEach, afterAll, it, expect, beforeAll } from 'vitest';
import { trace } from '@opentelemetry/api';
import httpStatusCodes from 'http-status-codes';
import request from 'supertest';
import type { Response as SuperagentResponse } from 'superagent';
import { createRequestSender, type RequestSender } from '@map-colonies/openapi-supertest';
import type { Application } from 'express';
import type { DependencyContainer } from 'tsyringe';
import { createBasemapSchema } from '@map-colonies/app-shared';
import { CapabilityWMTSSchema } from '@map-colonies/wmts-client';
import type { paths, operations, components } from '@openapi';
import { getApp } from '@src/app';
import { SERVICES } from '@common/constants';
import { initConfig } from '@src/common/config';
import { Status, type Basemap, type BasemapLayerOutput } from '@src/basemaps/models/types';
import { LayerRasterRecordSchema } from '@src/basemaps/models/catalogTypes';
import { CONFIG_SERVER_CLIENT } from '@src/clients/configServer/configServerClient';
import { HttpConfigServerClient } from '@src/clients/configServer/httpConfigServerClient';
import { FileConfigServerClient } from '@src/clients/configServer/fileConfigServerClient';
import { RASTER_CATALOG_CLIENT } from '@src/clients/rasterCatalog/rasterCatalogClient';
import { HttpRasterCatalogClient } from '@src/clients/rasterCatalog/httpRasterCatalogClient';
import { MAP_SERVER_CAPABILITIES_CLIENT } from '@src/clients/mapServer/mapServerCapabilitiesClient';
import { HttpMapServerCapabilitiesClient } from '@src/clients/mapServer/httpMapServerCapabilitiesClient';
import {
  FIXTURE_CATALOG_PRODUCT,
  FIXTURE_UNRESOLVED_LAYER_IDS,
  FALLBACK_BASEMAPS,
  currentBasemap,
  compositeBasemap,
  minimalBasemap,
} from '@tests/fixtures/fallbackBasemaps';

const BASEMAP_RESPONSE_SCHEMA = createBasemapSchema(LayerRasterRecordSchema, CapabilityWMTSSchema);
const UNRESOLVED_LAYER_IDS = FIXTURE_UNRESOLVED_LAYER_IDS;
const WMTS_CAPABILITIES_PATH = '/wmts/1.0.0/WMTSCapabilities.xml';
const RECORD_ID = 'catalog-record-id';
const WMTS_LAYER_ID = `${FIXTURE_CATALOG_PRODUCT.productId}-${FIXTURE_CATALOG_PRODUCT.productType}`;
const TOKEN = 'fallback-mode-test-token';
const FIXTURE_BASE_MAPS = JSON.stringify(FALLBACK_BASEMAPS);

function cswResponseXml(requestBody: string): string {
  const matches = requestBody.includes(FIXTURE_CATALOG_PRODUCT.productId) && requestBody.includes(FIXTURE_CATALOG_PRODUCT.productType);
  const record = `<mc:MCRasterRecord>
    <mc:id>${RECORD_ID}</mc:id>
    <mc:productId>${FIXTURE_CATALOG_PRODUCT.productId}</mc:productId>
    <mc:productVersion>1.0</mc:productVersion>
    <mc:productType>${FIXTURE_CATALOG_PRODUCT.productType}</mc:productType>
    <mc:links scheme="WMTS" name="${WMTS_LAYER_ID}" description="">https://mapproxy.test/api/raster/v1/wmts</mc:links>
  </mc:MCRasterRecord>`;
  return `<csw:GetRecordsResponse xmlns:csw="http://www.opengis.net/cat/csw/2.0.2" xmlns:mc="http://schema.mapcolonies.com/raster">
  <csw:SearchResults numberOfRecordsMatched="${matches ? 1 : 0}" numberOfRecordsReturned="${matches ? 1 : 0}">${matches ? record : ''}</csw:SearchResults>
</csw:GetRecordsResponse>`;
}
const TILE_TEMPLATE = `https://mapproxy.test/api/raster/v1/wmts/${WMTS_LAYER_ID}/{TileMatrixSet}/{TileMatrix}/{TileCol}/{TileRow}.png`;
const WMTS_CAPABILITIES_XML = `<Capabilities><Contents>
  <Layer>
    <ows:Identifier>${WMTS_LAYER_ID}</ows:Identifier>
    <Style isDefault="true"><ows:Identifier>default</ows:Identifier></Style>
    <Format>image/png</Format>
    <TileMatrixSetLink><TileMatrixSet>WorldCRS84</TileMatrixSet></TileMatrixSetLink>
    <ResourceURL format="image/png" resourceType="tile" template="${TILE_TEMPLATE}"/>
  </Layer>
  <TileMatrixSet>
    <ows:Identifier>WorldCRS84</ows:Identifier>
    <TileMatrix><ows:Identifier>00</ows:Identifier></TileMatrix>
    <TileMatrix><ows:Identifier>01</ows:Identifier></TileMatrix>
  </TileMatrixSet>
</Contents></Capabilities>`;

function binaryParser(res: SuperagentResponse, callback: (err: Error | null, body: Buffer) => void): void {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
}

async function startServer(handler: (req: http.IncomingMessage, body: string) => string): Promise<[http.Server, string]> {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk: Buffer) => (body += chunk.toString()));
    req.on('end', () => {
      res.writeHead(httpStatusCodes.OK, { 'Content-Type': 'text/xml' });
      res.end(handler(req, body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return [server, `http://127.0.0.1:${(server.address() as AddressInfo).port}`];
}

async function stopServer(server: http.Server): Promise<void> {
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

function setOrDeleteEnv(name: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}

interface BuildAppOptions {
  fallbackMode?: string;
  storagePath?: string;
  baseMaps?: string;
}

async function buildApp(options: BuildAppOptions = {}): Promise<[Application, DependencyContainer]> {
  setOrDeleteEnv('FALLBACK_MODE', options.fallbackMode);
  setOrDeleteEnv('FALLBACK_STORAGE_PATH', options.storagePath);
  setOrDeleteEnv('BASE_MAPS', options.baseMaps);
  await initConfig();
  return getApp({
    override: [
      { token: SERVICES.LOGGER, provider: { useValue: await jsLogger({ enabled: false }) } },
      { token: SERVICES.TRACER, provider: { useValue: trace.getTracer('testTracer') } },
    ],
    useChild: true,
  });
}

function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}

describe('FALLBACK_MODE', () => {
  const originalValues = Object.fromEntries(
    [
      'FALLBACK_MODE',
      'FALLBACK_STORAGE_PATH',
      'BASE_MAPS',
      'MAP_SERVER_URL',
      'RASTER_CATALOG_URL',
      'ACCESS_TOKEN_TOKEN_VALUE',
      'ACCESS_TOKEN_INJECTION_TYPE',
    ].map((name) => [name, process.env[name]])
  );
  let mapProxy: http.Server;
  let mapProxyUrl: string;
  let mapProxyRequests: string[];
  let pycsw: http.Server;
  let pycswUrl: string;
  let pycswRequests: { url: string; tokenHeader: string | undefined }[];
  let tempDir: string;

  beforeAll(async () => {
    await initConfig();
    [mapProxy, mapProxyUrl] = await startServer((req) => {
      mapProxyRequests.push(req.url ?? '');
      return WMTS_CAPABILITIES_XML;
    });
    [pycsw, pycswUrl] = await startServer((req, body) => {
      pycswRequests.push({ url: req.url ?? '', tokenHeader: req.headers.token as string | undefined });
      return cswResponseXml(body);
    });
  });

  beforeEach(() => {
    mapProxyRequests = [];
    pycswRequests = [];
    process.env.MAP_SERVER_URL = mapProxyUrl;
    process.env.RASTER_CATALOG_URL = pycswUrl;
    tempDir = mkdtempSync(path.join(tmpdir(), 'bmm-fallback-'));
  });

  afterEach(() => {
    for (const [name, value] of Object.entries(originalValues)) {
      restoreEnv(name, value);
    }
    rmSync(tempDir, { recursive: true, force: true });
  });

  afterAll(async () => {
    await Promise.all([stopServer(mapProxy), stopServer(pycsw)]);
  });

  describe('normal mode', () => {
    it.each([undefined, 'false'])('should register the real HTTP data-source clients when FALLBACK_MODE=%s', async (value) => {
      const [, container] = await buildApp({ fallbackMode: value });

      expect(container.resolve(CONFIG_SERVER_CLIENT)).toBeInstanceOf(HttpConfigServerClient);
      expect(container.resolve(RASTER_CATALOG_CLIENT)).toBeInstanceOf(HttpRasterCatalogClient);
      expect(container.resolve(MAP_SERVER_CAPABILITIES_CLIENT)).toBeInstanceOf(HttpMapServerCapabilitiesClient);
    });

    it('should refuse to start on a malformed value instead of silently picking a mode', async () => {
      await expect(buildApp({ fallbackMode: 'yes' })).rejects.toThrow(/invalid FALLBACK_MODE/);
    });

    it('should start without any fallback configuration', async () => {
      const [, container] = await buildApp();

      expect(container.resolve(CONFIG_SERVER_CLIENT)).toBeInstanceOf(HttpConfigServerClient);
    });

    it('should never consume BASE_MAPS as its data source, even when set', async () => {
      const [, container] = await buildApp({ storagePath: path.join(tempDir, 'basemaps.json'), baseMaps: FIXTURE_BASE_MAPS });

      expect(container.resolve(CONFIG_SERVER_CLIENT)).toBeInstanceOf(HttpConfigServerClient);
    });
  });

  describe('fallback mode: missing configuration', () => {
    it('should refuse to start when the whole fallback section is absent', async () => {
      await expect(buildApp({ fallbackMode: 'true' })).rejects.toThrow(/FALLBACK_MODE=true requires the fallback configuration/);
    });

    it('should refuse to start when the fallback section is incomplete', async () => {
      await expect(buildApp({ fallbackMode: 'true', storagePath: path.join(tempDir, 'basemaps.json') })).rejects.toThrow(
        /fallback\.basemaps: Required/
      );
    });
  });

  describe('fallback mode: initialization', () => {
    it('should register a FileConfigServerClient, keeping the real Raster Catalog and MapProxy clients', async () => {
      const storagePath = path.join(tempDir, 'basemaps.json');
      const [, container] = await buildApp({ fallbackMode: 'true', storagePath, baseMaps: FIXTURE_BASE_MAPS });

      expect(container.resolve(CONFIG_SERVER_CLIENT)).toBeInstanceOf(FileConfigServerClient);
      expect(container.resolve(RASTER_CATALOG_CLIENT)).toBeInstanceOf(HttpRasterCatalogClient);
      expect(container.resolve(MAP_SERVER_CAPABILITIES_CLIENT)).toBeInstanceOf(HttpMapServerCapabilitiesClient);
    });

    it('should initialize the storage file from BASE_MAPS when none exists yet', async () => {
      const storagePath = path.join(tempDir, 'basemaps.json');

      expect(existsSync(storagePath)).toBe(false);

      await buildApp({ fallbackMode: 'true', storagePath, baseMaps: FIXTURE_BASE_MAPS });

      expect(existsSync(storagePath)).toBe(true);

      const persisted = JSON.parse(readFileSync(storagePath, 'utf8')) as { version: number; basemaps: unknown[] };

      expect(persisted.version).toBe(1);
      expect(persisted.basemaps).toHaveLength(FALLBACK_BASEMAPS.length);
    });

    it('should initialize an empty persisted collection when BASE_MAPS is an empty document, without reinitializing on the next start', async () => {
      const storagePath = path.join(tempDir, 'basemaps.json');
      await buildApp({ fallbackMode: 'true', storagePath, baseMaps: JSON.stringify([]) });

      const [, container] = await buildApp({ fallbackMode: 'true', storagePath, baseMaps: FIXTURE_BASE_MAPS });
      const client = container.resolve<FileConfigServerClient>(CONFIG_SERVER_CLIENT);

      // the persisted empty collection takes precedence - BASE_MAPS being non-empty on the second start changes nothing
      expect((await client.getLatest()).document.basemaps).toEqual([]);
    });

    it('should let an existing persisted file take precedence over BASE_MAPS on every start after the first', async () => {
      const storagePath = path.join(tempDir, 'basemaps.json');
      await buildApp({ fallbackMode: 'true', storagePath, baseMaps: FIXTURE_BASE_MAPS });

      const requestSender = await createRequestSender<paths, operations>(
        'openapi3.yaml',
        (await buildApp({ fallbackMode: 'true', storagePath, baseMaps: FIXTURE_BASE_MAPS }))[0]
      );
      await requestSender.deleteBasemap({ pathParams: { basemapId: minimalBasemap.id } });

      // restart again with the *same* storage path - BASE_MAPS is ignored, the deletion must survive
      const [, container] = await buildApp({ fallbackMode: 'true', storagePath, baseMaps: FIXTURE_BASE_MAPS });
      const client = container.resolve<FileConfigServerClient>(CONFIG_SERVER_CLIENT);
      const { document, version } = await client.getLatest();

      expect(document.basemaps).toHaveLength(FALLBACK_BASEMAPS.length - 1);
      expect(document.basemaps.some((basemap) => (basemap as { id: string }).id === minimalBasemap.id)).toBe(false);
      expect(version).toBe(2);
    });

    it('should fail startup with a clear error when the persisted file is corrupted', async () => {
      const storagePath = path.join(tempDir, 'basemaps.json');
      writeFileSync(storagePath, '{ not valid json');

      await expect(buildApp({ fallbackMode: 'true', storagePath, baseMaps: FIXTURE_BASE_MAPS })).rejects.toThrow(/is corrupted/);
    });

    it('should fail startup with a clear error when the persisted file has the wrong shape', async () => {
      const storagePath = path.join(tempDir, 'basemaps.json');
      writeFileSync(storagePath, JSON.stringify({ basemaps: 'not-an-array' }));

      await expect(buildApp({ fallbackMode: 'true', storagePath, baseMaps: FIXTURE_BASE_MAPS })).rejects.toThrow(/is corrupted/);
    });

    it('should fail startup with a clear error when the storage directory does not exist', async () => {
      const storagePath = path.join(tempDir, 'missing-subdir', 'basemaps.json');

      await expect(buildApp({ fallbackMode: 'true', storagePath, baseMaps: FIXTURE_BASE_MAPS })).rejects.toThrow(/does not exist/);
    });
  });

  describe('fallback mode: request handling', () => {
    let app: Application;
    let requestSender: RequestSender<paths, operations>;
    let storagePath: string;

    beforeEach(async () => {
      storagePath = path.join(tempDir, 'basemaps.json');
      [app] = await buildApp({ fallbackMode: 'true', storagePath, baseMaps: FIXTURE_BASE_MAPS });
      requestSender = await createRequestSender<paths, operations>('openapi3.yaml', app);
    });

    function catalogLayers(basemaps: Basemap[]): BasemapLayerOutput[] {
      return basemaps.flatMap((basemap) => basemap.layers).filter((layer) => layer.source.type === 'CATALOG_RESOURCE');
    }

    it('should list the fixture basemaps through the real resolution pipeline, conforming to the API spec and output schema', async () => {
      const response = await requestSender.listBasemaps();

      expect(response.status).toBe(httpStatusCodes.OK);
      expect(response).toSatisfyApiSpec();

      const basemaps = response.body as Basemap[];

      expect(basemaps.map((basemap) => basemap.id)).toEqual(FALLBACK_BASEMAPS.map((basemap) => basemap.id));

      for (const basemap of basemaps) {
        expect(BASEMAP_RESPONSE_SCHEMA.safeParse(basemap).success).toBe(true);
      }

      const layers = catalogLayers(basemaps);
      const unresolved = layers.filter((layer) => UNRESOLVED_LAYER_IDS.includes(layer.id));
      const resolved = layers.filter((layer) => !UNRESOLVED_LAYER_IDS.includes(layer.id));

      expect(unresolved.map((layer) => layer.id)).toEqual(UNRESOLVED_LAYER_IDS);

      for (const layer of unresolved) {
        expect(layer.source).toMatchObject({ status: Status.UNRESOLVED, layer: null, capabilities: null });
      }

      expect(resolved.length).toBeGreaterThan(0);

      for (const layer of resolved) {
        expect(layer.source).toMatchObject({
          status: Status.RESOLVED,
          layer: { id: RECORD_ID, productId: FIXTURE_CATALOG_PRODUCT.productId, productType: FIXTURE_CATALOG_PRODUCT.productType },
        });

        const { capabilities } = layer.source as { capabilities: unknown };

        expect(CapabilityWMTSSchema.safeParse(capabilities).success).toBe(true);
        expect(capabilities).toMatchObject({ id: WMTS_LAYER_ID, url: [{ template: TILE_TEMPLATE }] });
      }

      expect(pycswRequests.length).toBeGreaterThan(0);
      expect(mapProxyRequests).toEqual([WMTS_CAPABILITIES_PATH]);
    });

    it('should send the configured access token to PyCSW and MapProxy (queryParam), as in normal mode', async () => {
      process.env.ACCESS_TOKEN_TOKEN_VALUE = TOKEN;
      const [tokenApp] = await buildApp({ fallbackMode: 'true', storagePath: path.join(tempDir, 'token.json'), baseMaps: FIXTURE_BASE_MAPS });
      const tokenSender = await createRequestSender<paths, operations>('openapi3.yaml', tokenApp);

      const response = await tokenSender.getBasemap({ pathParams: { basemapId: compositeBasemap.id } });

      expect(response.status).toBe(httpStatusCodes.OK);
      expect(mapProxyRequests).toEqual([`${WMTS_CAPABILITIES_PATH}?token=${TOKEN}`]);
      expect(pycswRequests.length).toBeGreaterThan(0);
      expect(pycswRequests.every((pycswRequest) => pycswRequest.url === `/?token=${TOKEN}`)).toBe(true);
      expect((response.body as Basemap).layers.map((layer) => layer.source.status)).toEqual([
        Status.RESOLVED,
        Status.RESOLVED,
        Status.RESOLVED,
        Status.UNRESOLVED,
      ]);
    });

    it('should not fall back to static records when PyCSW is unreachable - catalog layers come back UNRESOLVED', async () => {
      process.env.RASTER_CATALOG_URL = 'http://127.0.0.1:1';
      const [unreachableApp] = await buildApp({
        fallbackMode: 'true',
        storagePath: path.join(tempDir, 'unreachable.json'),
        baseMaps: FIXTURE_BASE_MAPS,
      });
      const unreachableSender = await createRequestSender<paths, operations>('openapi3.yaml', unreachableApp);

      const response = await unreachableSender.listBasemaps();

      expect(response.status).toBe(httpStatusCodes.OK);

      for (const layer of catalogLayers(response.body as Basemap[])) {
        expect(layer.source).toMatchObject({ status: Status.UNRESOLVED, layer: null, capabilities: null });
      }
    });

    it('should create, update and delete through the file-backed store, with role validation still applied, and persist across a simulated restart', async () => {
      const { id: fixtureId, ...fixture } = currentBasemap;
      const writeInput = { ...fixture, layers: fixture.layers.filter((layer) => !UNRESOLVED_LAYER_IDS.includes(layer.id)) };

      const createResponse = await requestSender.createBasemap({
        requestBody: { ...writeInput, name: 'Created in fallback mode' } as unknown as components['schemas']['basemapWriteInput'],
      });

      expect(createResponse.status).toBe(httpStatusCodes.CREATED);
      expect(createResponse).toSatisfyApiSpec();

      const created = createResponse.body as Basemap;

      expect((await requestSender.getBasemap({ pathParams: { basemapId: fixtureId } })).body).toMatchObject({ isCurrent: false });

      const updateResponse = await requestSender.updateBasemap({
        pathParams: { basemapId: created.id },
        requestBody: { ...writeInput, name: 'Renamed', isCurrent: false } as unknown as components['schemas']['basemapWriteInput'],
      });

      expect(updateResponse.status).toBe(httpStatusCodes.OK);
      expect((updateResponse.body as Basemap).name).toBe('Renamed');

      const invalidResponse = await requestSender.updateBasemap({
        pathParams: { basemapId: created.id },
        requestBody: {
          ...writeInput,
          layers: [...writeInput.layers, { ...writeInput.layers[0]!, id: 'duplicate-order' }],
        } as unknown as components['schemas']['basemapWriteInput'],
      });

      expect(invalidResponse.status).toBe(httpStatusCodes.BAD_REQUEST);
      expect(invalidResponse.body).toMatchObject({ message: expect.stringContaining('duplicate layer order') as unknown });

      // simulated restart: a fresh app instance against the same storage path, with BASE_MAPS still set, must load
      // the persisted file (including the just-created basemap) rather than reinitializing from BASE_MAPS.
      const [restartedApp] = await buildApp({ fallbackMode: 'true', storagePath, baseMaps: FIXTURE_BASE_MAPS });
      const restartedSender = await createRequestSender<paths, operations>('openapi3.yaml', restartedApp);

      expect((await restartedSender.getBasemap({ pathParams: { basemapId: created.id } })).body).toMatchObject({ name: 'Renamed' });
      expect((await restartedSender.listBasemaps()).body as unknown[]).toHaveLength(FALLBACK_BASEMAPS.length + 1);
    });

    it('should refuse to delete the current default basemap, leaving the file-backed store untouched', async () => {
      const before = readFileSync(storagePath, 'utf8');

      const response = await requestSender.deleteBasemap({ pathParams: { basemapId: currentBasemap.id } });

      expect(response.status).toBe(httpStatusCodes.CONFLICT);
      expect(response).toSatisfyApiSpec();
      expect(readFileSync(storagePath, 'utf8')).toBe(before);
      expect((await requestSender.getBasemap({ pathParams: { basemapId: currentBasemap.id } })).status).toBe(httpStatusCodes.OK);
    });

    it('should re-derive the id on an update that changes the layers, leaving one entry in the file-backed store', async () => {
      const { id: fixtureId, ...fixture } = currentBasemap;
      const writeInput = { ...fixture, layers: fixture.layers.filter((layer) => !UNRESOLVED_LAYER_IDS.includes(layer.id)) };
      const createResponse = await requestSender.createBasemap({
        requestBody: { ...writeInput, name: 'Composed in fallback mode' } as unknown as components['schemas']['basemapWriteInput'],
      });
      const created = createResponse.body as Basemap;
      const addedLayer = {
        id: 'added-external',
        order: writeInput.layers.length,
        opacity: 1,
        source: { type: 'EXTERNAL', details: { protocol: 'XYZ', name: 'added', url: 'https://tiles.example.com/added/{z}/{x}/{y}.png' } },
      };

      const updateResponse = await requestSender.updateBasemap({
        pathParams: { basemapId: created.id },
        requestBody: { ...writeInput, layers: [...writeInput.layers, addedLayer] } as unknown as components['schemas']['basemapWriteInput'],
      });

      expect(updateResponse.status).toBe(httpStatusCodes.OK);

      const updated = updateResponse.body as Basemap;

      expect(updated.id).not.toBe(created.id);
      expect((await requestSender.getBasemap({ pathParams: { basemapId: created.id } })).status).toBe(httpStatusCodes.NOT_FOUND);
      expect((await requestSender.getBasemap({ pathParams: { basemapId: fixtureId } })).status).toBe(httpStatusCodes.OK);

      const [restartedApp] = await buildApp({ fallbackMode: 'true', storagePath, baseMaps: FIXTURE_BASE_MAPS });
      const restartedSender = await createRequestSender<paths, operations>('openapi3.yaml', restartedApp);

      expect((await restartedSender.getBasemap({ pathParams: { basemapId: updated.id } })).status).toBe(httpStatusCodes.OK);
      expect((await restartedSender.listBasemaps()).body as unknown[]).toHaveLength(FALLBACK_BASEMAPS.length + 1);
    });

    it('should export a fixture basemap without network access and validate the package back on import', async () => {
      const exportResponse = await request(app).get(`/basemaps/${compositeBasemap.id}/export`).buffer(true).parse(binaryParser);

      expect(exportResponse.status).toBe(httpStatusCodes.OK);

      const packageBuffer = exportResponse.body as Buffer;
      const zip = await jsZip.loadAsync(packageBuffer);

      expect(Object.keys(zip.files)).toEqual(expect.arrayContaining(['basemap.json', 'thumbnail.png']));

      const importResponse = await request(app)
        .post('/basemaps/import/validate')
        .attach('package', packageBuffer, { filename: 'basemap.zip', contentType: 'application/zip' });

      expect(importResponse.status).toBe(httpStatusCodes.OK);
      expect(importResponse).toSatisfyApiSpec();

      const review = importResponse.body as {
        id: string;
        name: string;
        layers: BasemapLayerOutput[];
        thumbnail: { url: string };
      };

      expect(review.id).toBe('DUMMY');
      expect(review.name).toBe(compositeBasemap.name);
      expect(review.thumbnail.url).toMatch(/^data:image\/png;base64,/);
      expect(review.layers.map((layer) => layer.source.status)).toEqual([Status.RESOLVED, Status.RESOLVED, Status.RESOLVED, Status.UNRESOLVED]);
    });
  });
});
