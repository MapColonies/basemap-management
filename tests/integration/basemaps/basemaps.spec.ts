import jsZip from 'jszip';
import { jsLogger } from '@map-colonies/js-logger';
import { describe, beforeEach, it, expect, beforeAll } from 'vitest';
import { trace } from '@opentelemetry/api';
import httpStatusCodes from 'http-status-codes';
import request from 'supertest';
import type { Response as SuperagentResponse } from 'superagent';
import { createRequestSender, type RequestSender } from '@map-colonies/openapi-supertest';
import type { Application } from 'express';
import type { CapabilityWMTS } from '@map-colonies/wmts-client';
import { Domain, ProductType } from '@map-colonies/types';
import { SourceType } from '@map-colonies/app-shared';
import { generateBasemapId } from '@map-colonies/app-shared/node';
import type { paths, operations, components } from '@openapi';
import { Status, type PersistedBasemap } from '@src/basemaps/models/types';
import { getApp } from '@src/app';
import { SERVICES } from '@common/constants';
import { initConfig } from '@src/common/config';
import { CONFIG_SERVER_CLIENT } from '@src/clients/configServer/configServerClient';
import { InMemoryConfigServerClient } from '@src/clients/configServer/inMemoryConfigServerClient';
import { buildImageBuffer } from '@tests/helpers/imageBuffers';
import { RASTER_CATALOG_CLIENT, type IRasterCatalogClient } from '@src/clients/rasterCatalog/rasterCatalogClient';
import { UpstreamServiceError } from '@common/errors';
import { MAP_SERVER_CAPABILITIES_CLIENT, type IMapServerCapabilitiesClient } from '@src/clients/mapServer/mapServerCapabilitiesClient';
import type { LayerRasterRecord } from '@src/basemaps/models/catalogTypes';

const UPLOAD_MAX_SIZE_BYTES = 2097152;
const MULTIPART_ENVELOPE_ALLOWANCE_BYTES = 64 * 1024;
const KNOWN_PRODUCT_ID = '12345';
const WMTS_LINK_NAME = '12345-Orthophoto';
const RESOLVED_LAYER: LayerRasterRecord = {
  id: 'record-1',
  productId: KNOWN_PRODUCT_ID,
  productType: ProductType.ORTHOPHOTO,
  productName: 'France Satellite',
  links: [{ protocol: 'WMTS', name: WMTS_LINK_NAME, url: 'https://mapproxy/wmts' }],
};
const CAPABILITY: CapabilityWMTS = {
  id: WMTS_LINK_NAME,
  style: [{ value: 'default', isDefault: 'true' }],
  format: ['image/jpeg'],
  tileMatrixSet: [{ tileMatrixSetID: 'WorldCRS84', tileMatrixLabels: ['0', '1'] }],
  url: [{ format: 'image/jpeg', resourceType: 'tile', template: 'https://mapproxy/wmts/{TileMatrix}/{TileCol}/{TileRow}.jpeg' }],
};

function binaryParser(res: SuperagentResponse, callback: (err: Error | null, body: Buffer) => void): void {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
}

describe('basemaps', () => {
  let app: Application;
  let requestSender: RequestSender<paths, operations>;
  let configServerClient: InMemoryConfigServerClient;
  const rasterCatalogClient: IRasterCatalogClient = {
    resolveLayers: async (uniqueness) =>
      Promise.resolve(
        uniqueness.map(({ productId, productType }) => ({
          status: 'fulfilled',
          value: RESOLVED_LAYER.productId === productId && RESOLVED_LAYER.productType === productType ? RESOLVED_LAYER : null,
        }))
      ),
  };
  let mapServerCapabilities: CapabilityWMTS[];
  const mapServerClient: IMapServerCapabilitiesClient = {
    getCapabilities: async () => Promise.resolve(mapServerCapabilities),
  };

  beforeAll(async () => {
    await initConfig();
  });

  beforeEach(async () => {
    configServerClient = new InMemoryConfigServerClient();
    mapServerCapabilities = [CAPABILITY];
    [app] = await getApp({
      override: [
        { token: SERVICES.LOGGER, provider: { useValue: await jsLogger({ enabled: false }) } },
        { token: SERVICES.TRACER, provider: { useValue: trace.getTracer('testTracer') } },
        { token: CONFIG_SERVER_CLIENT, provider: { useValue: configServerClient } },
        { token: RASTER_CATALOG_CLIENT, provider: { useValue: rasterCatalogClient } },
        { token: MAP_SERVER_CAPABILITIES_CLIENT, provider: { useValue: mapServerClient } },
      ],
      useChild: true,
    });
    requestSender = await createRequestSender<paths, operations>('openapi3.yaml', app);
  });

  function readyThumbnail(): { url: string } {
    return { url: `data:image/png;base64,${buildImageBuffer().toString('base64')}` };
  }

  function externalLayer(name: string): components['schemas']['basemapLayerInput'] {
    return {
      id: 'l1',
      order: 0,
      opacity: 1,
      source: { type: SourceType.EXTERNAL, details: { protocol: 'XYZ', name, url: `https://tiles.example.com/${name}/{z}/{x}/{y}.png` } },
    };
  }

  describe('removed thumbnail upload endpoint', () => {
    it('should no longer expose POST /basemaps/thumbnails', async () => {
      const response = await request(app)
        .post('/basemaps/thumbnails')
        .attach('thumbnail', buildImageBuffer(), { filename: 'thumb.png', contentType: 'image/png' });

      expect(response.status).not.toBe(httpStatusCodes.CREATED);
      expect(response.status).toBeGreaterThanOrEqual(httpStatusCodes.BAD_REQUEST);
    });
  });

  describe('CRUD', () => {
    it('should create, list, get, update, and delete a basemap', async () => {
      const thumbnail = readyThumbnail();

      const createResponse = await requestSender.createBasemap({
        requestBody: { name: 'Satellite Europe', thumbnail, isCurrent: false, isForPreview: false, layers: [] },
      });

      expect(createResponse.status).toBe(httpStatusCodes.CREATED);
      expect(createResponse).toSatisfyApiSpec();

      const basemapId = (createResponse.body as { id: string }).id;

      const listResponse = await requestSender.listBasemaps();

      expect(listResponse.status).toBe(httpStatusCodes.OK);
      expect(listResponse.body as unknown[]).toHaveLength(1);

      const getResponse = await requestSender.getBasemap({ pathParams: { basemapId } });

      expect(getResponse.status).toBe(httpStatusCodes.OK);
      expect((getResponse.body as { name: string }).name).toBe('Satellite Europe');

      const updateResponse = await requestSender.updateBasemap({
        pathParams: { basemapId },
        requestBody: { name: 'Renamed', thumbnail, isCurrent: false, isForPreview: false, layers: [] },
      });

      expect(updateResponse.status).toBe(httpStatusCodes.OK);
      expect((updateResponse.body as { name: string }).name).toBe('Renamed');

      const deleteResponse = await requestSender.deleteBasemap({ pathParams: { basemapId } });

      expect(deleteResponse.status).toBe(httpStatusCodes.NO_CONTENT);

      const afterDelete = await requestSender.getBasemap({ pathParams: { basemapId } });

      expect(afterDelete.status).toBe(httpStatusCodes.NOT_FOUND);
    });

    it('should reject an invalid opacity with 400', async () => {
      const thumbnail = readyThumbnail();

      const response = await requestSender.createBasemap({
        requestBody: {
          name: 'Bad Opacity',
          thumbnail,
          isCurrent: false,
          isForPreview: false,
          layers: [
            {
              id: 'l1',
              order: 0,
              opacity: 2,
              source: { type: SourceType.EXTERNAL, details: { protocol: 'XYZ', name: 'n', url: 'https://example.com/{z}/{x}/{y}' } },
            },
          ],
        },
      });

      expect(response.status).toBe(httpStatusCodes.BAD_REQUEST);
      expect((response.body as { message: string }).message).toBe('request/body/layers/0/opacity must be <= 1');
    });

    it.each(['', '   '])('should reject the blank thumbnail url %j with 400 from the Zod validation', async (url) => {
      const response = await request(app)
        .post('/basemaps')
        .send({ name: 'Blank Thumbnail', thumbnail: { ...readyThumbnail(), url }, isCurrent: false, isForPreview: false, layers: [] });

      expect(response.status).toBe(httpStatusCodes.BAD_REQUEST);
      expect(response.body).toEqual({
        message: 'thumbnail.url: thumbnail.url must not be empty',
      });
      expect(configServerClient.document.basemaps).toEqual([]);
    });

    it('should return 404 for an unknown basemap id', async () => {
      const response = await requestSender.getBasemap({ pathParams: { basemapId: 'does-not-exist' } });

      expect(response.status).toBe(httpStatusCodes.NOT_FOUND);
    });

    it('should return 404 when updating an unknown basemap id', async () => {
      const thumbnail = readyThumbnail();
      const response = await requestSender.updateBasemap({
        pathParams: { basemapId: 'does-not-exist' },
        requestBody: { name: 'x', thumbnail, isCurrent: false, isForPreview: false, layers: [] },
      });

      expect(response.status).toBe(httpStatusCodes.NOT_FOUND);
    });

    it('should return 404 when deleting an unknown basemap id', async () => {
      const response = await requestSender.deleteBasemap({ pathParams: { basemapId: 'does-not-exist' } });

      expect(response.status).toBe(httpStatusCodes.NOT_FOUND);
    });

    it('should clear isCurrent from the previous owner when it is set on a new basemap', async () => {
      const thumbnail = readyThumbnail();
      const first = await requestSender.createBasemap({
        requestBody: { name: 'First', thumbnail, isCurrent: true, isForPreview: false, layers: [externalLayer('first')] },
      });
      const firstId = (first.body as { id: string }).id;

      await requestSender.createBasemap({
        requestBody: { name: 'Second', thumbnail, isCurrent: true, isForPreview: false, layers: [externalLayer('second')] },
      });

      const refreshedFirst = await requestSender.getBasemap({ pathParams: { basemapId: firstId } });

      expect((refreshedFirst.body as { isCurrent: boolean }).isCurrent).toBe(false);
    });

    it('should derive the basemap id from its layer sources instead of accepting one from the caller', async () => {
      const thumbnail = readyThumbnail();
      const layers = [externalLayer('derived')];

      const response = await requestSender.createBasemap({
        requestBody: { name: 'Derived', thumbnail, isCurrent: false, isForPreview: false, layers },
      });

      expect(response.status).toBe(httpStatusCodes.CREATED);
      expect((response.body as { id: string }).id).toBe(generateBasemapId(layers));
    });

    it('should reject a second basemap built from the same layer sources with 409, leaving the first untouched', async () => {
      const thumbnail = readyThumbnail();
      const layers = [externalLayer('duplicate')];
      const first = await requestSender.createBasemap({
        requestBody: { name: 'Original', thumbnail, isCurrent: false, isForPreview: false, layers },
      });
      const firstId = (first.body as { id: string }).id;

      const response = await requestSender.createBasemap({
        requestBody: { name: 'Duplicate', thumbnail, isCurrent: false, isForPreview: false, layers },
      });

      expect(response).toSatisfyApiSpec();
      expect(response.status).toBe(httpStatusCodes.CONFLICT);
      expect((response.body as { message: string }).message).toContain('already has the same set of layer sources');
      expect((response.body as { message: string }).message).not.toContain(firstId);

      const refreshed = await requestSender.getBasemap({ pathParams: { basemapId: firstId } });

      expect((refreshed.body as { name: string }).name).toBe('Original');
    });

    it('should re-derive the basemap id when its layers change, replacing the entry under the original id', async () => {
      const thumbnail = readyThumbnail();
      const created = await requestSender.createBasemap({
        requestBody: { name: 'Composed', thumbnail, isCurrent: false, isForPreview: false, layers: [externalLayer('before')] },
      });
      const basemapId = (created.body as { id: string }).id;

      const response = await requestSender.updateBasemap({
        pathParams: { basemapId },
        requestBody: { name: 'Composed', thumbnail, isCurrent: false, isForPreview: false, layers: [externalLayer('after')] },
      });

      expect(response.status).toBe(httpStatusCodes.OK);

      const updatedId = (response.body as { id: string }).id;

      expect(updatedId).toBe(generateBasemapId([externalLayer('after')]));
      expect(updatedId).not.toBe(basemapId);
      expect(configServerClient.document.basemaps).toHaveLength(1);
      expect((await requestSender.getBasemap({ pathParams: { basemapId } })).status).toBe(httpStatusCodes.NOT_FOUND);
      expect((await requestSender.getBasemap({ pathParams: { basemapId: updatedId } })).status).toBe(httpStatusCodes.OK);
    });

    it('should reject with 409 an update whose new layer composition belongs to another basemap', async () => {
      const thumbnail = readyThumbnail();
      const occupant = await requestSender.createBasemap({
        requestBody: { name: 'Occupant', thumbnail, isCurrent: false, isForPreview: false, layers: [externalLayer('occupied')] },
      });
      const target = await requestSender.createBasemap({
        requestBody: { name: 'Target', thumbnail, isCurrent: false, isForPreview: false, layers: [externalLayer('target')] },
      });
      const basemapId = (target.body as { id: string }).id;
      const before = structuredClone(configServerClient.document);

      const response = await requestSender.updateBasemap({
        pathParams: { basemapId },
        requestBody: { name: 'Target', thumbnail, isCurrent: false, isForPreview: false, layers: [externalLayer('occupied')] },
      });

      expect(response.status).toBe(httpStatusCodes.CONFLICT);
      expect((response.body as { message: string }).message).toContain('Basemap "Occupant" already has the set of layer sources');
      expect((response.body as { message: string }).message).not.toContain((occupant.body as { id: string }).id);
      expect(configServerClient.document).toEqual(before);
    });

    it('should surface a config-server failure as an error response rather than hanging', async () => {
      configServerClient.getLatest = async () => Promise.reject(new Error('config-server unreachable'));

      const response = await requestSender.listBasemaps();

      expect(response.status).toBeGreaterThanOrEqual(httpStatusCodes.INTERNAL_SERVER_ERROR);
    });
  });

  describe('export / import', () => {
    async function createBasemapWithRasterLayer(): Promise<string> {
      const thumbnail = readyThumbnail();
      const createResponse = await requestSender.createBasemap({
        requestBody: {
          name: 'Satellite Europe',
          thumbnail,
          isCurrent: false,
          isForPreview: false,
          layers: [
            {
              id: 'l1',
              order: 0,
              opacity: 1,
              source: {
                type: SourceType.CATALOG_RESOURCE,
                domain: Domain.RASTER,
                uniqueness: { productId: KNOWN_PRODUCT_ID, productType: ProductType.ORTHOPHOTO },
              },
            },
          ],
        },
      });
      return (createResponse.body as { id: string }).id;
    }

    it('should export a basemap as a ZIP containing basemap.json and the thumbnail binary', async () => {
      const basemapId = await createBasemapWithRasterLayer();

      const response = await request(app).get(`/basemaps/${basemapId}/export`).buffer(true).parse(binaryParser);

      expect(response.status).toBe(httpStatusCodes.OK);
      expect(response.headers['content-type']).toContain('application/zip');
      expect(response.headers['content-disposition']).toBe(`attachment; filename="Satellite Europe.zip"; filename*=UTF-8''Satellite%20Europe.zip`);

      const zip = await jsZip.loadAsync(response.body as Buffer);

      expect(Object.keys(zip.files)).toContain('basemap.json');

      const manifest = JSON.parse(await zip.file('basemap.json')!.async('string')) as { layers: { source: unknown }[] };

      expect(manifest.layers[0]?.source).toEqual({
        type: SourceType.CATALOG_RESOURCE,
        domain: Domain.RASTER,
        uniqueness: { productId: KNOWN_PRODUCT_ID, productType: ProductType.ORTHOPHOTO },
      });
    });

    it('should offer a non-ASCII basemap name through the RFC 5987 filename* form, with an ASCII fallback', async () => {
      const createResponse = await requestSender.createBasemap({
        requestBody: {
          name: 'מפת בסיס',
          thumbnail: readyThumbnail(),
          isCurrent: false,
          isForPreview: false,
          layers: [
            {
              id: 'l1',
              order: 0,
              opacity: 1,
              source: { type: SourceType.EXTERNAL, details: { protocol: 'XYZ', name: 'n', url: 'https://example.com/hebrew/{z}/{x}/{y}' } },
            },
          ],
        },
      });
      const basemapId = (createResponse.body as { id: string }).id;

      const response = await request(app).get(`/basemaps/${basemapId}/export`).buffer(true).parse(binaryParser);

      expect(response.status).toBe(httpStatusCodes.OK);
      expect(response.headers['content-disposition']).toBe(
        `attachment; filename="___ ____.zip"; filename*=UTF-8''${encodeURIComponent('מפת בסיס.zip')}`
      );
    });

    it('should resolve a persisted catalog layer into its record and MapProxy capabilities on GET', async () => {
      const basemapId = await createBasemapWithRasterLayer();

      const response = await requestSender.getBasemap({ pathParams: { basemapId } });

      expect(response).toSatisfyApiSpec();

      const body = response.body as { layers: { source: unknown }[] };

      expect(body.layers[0]?.source).toEqual({
        type: SourceType.CATALOG_RESOURCE,
        domain: Domain.RASTER,
        uniqueness: { productId: KNOWN_PRODUCT_ID, productType: ProductType.ORTHOPHOTO },
        status: Status.RESOLVED,
        layer: RESOLVED_LAYER,
        capabilities: CAPABILITY,
      });
    });

    it('should accept a read response sent back as an update and persist only the input contract', async () => {
      const basemapId = await createBasemapWithRasterLayer();
      const read = (await requestSender.getBasemap({ pathParams: { basemapId } })).body as Record<string, unknown> & { layers: unknown[] };
      const response = await request(app)
        .put(`/basemaps/${basemapId}`)
        .send({ ...read, id: undefined });

      expect(response.status).toBe(httpStatusCodes.OK);
      expect((configServerClient.document.basemaps as PersistedBasemap[])[0]?.layers[0]?.source).toEqual({
        type: SourceType.CATALOG_RESOURCE,
        domain: Domain.RASTER,
        uniqueness: { productId: KNOWN_PRODUCT_ID, productType: ProductType.ORTHOPHOTO },
      });
    });

    it('should return an external layer as RESOLVED with its details unchanged on GET', async () => {
      const thumbnail = readyThumbnail();
      const details = { protocol: 'WMTS' as const, name: 'osm', url: 'https://example.com/wmts', extras: { layer: 'ortho' } };
      const createResponse = await requestSender.createBasemap({
        requestBody: {
          name: 'External',
          thumbnail,
          isCurrent: false,
          isForPreview: false,
          layers: [{ id: 'l1', order: 0, opacity: 1, source: { type: SourceType.EXTERNAL, details } }],
        },
      });
      const basemapId = (createResponse.body as { id: string }).id;

      const response = await requestSender.getBasemap({ pathParams: { basemapId } });

      expect(response).toSatisfyApiSpec();

      const body = response.body as { layers: { source: unknown }[] };

      expect(body.layers[0]?.source).toEqual({ type: SourceType.EXTERNAL, status: Status.RESOLVED, details });
    });

    it('should reject a catalog layer with an incomplete uniqueness with 400 (productId/productType are required)', async () => {
      const thumbnail = readyThumbnail();
      const uniqueness = { productId: 'unknown-product', productType: ProductType.ORTHOPHOTO };
      const createResponse = await request(app)
        .post('/basemaps')
        .send({
          name: 'Incomplete',
          thumbnail,
          isCurrent: false,
          isForPreview: false,
          layers: [{ id: 'l1', order: 0, opacity: 1, source: { type: SourceType.CATALOG_RESOURCE, domain: Domain.RASTER, uniqueness } }],
        });

      expect(createResponse.status).toBe(httpStatusCodes.BAD_REQUEST);
    });

    it('should reject a catalog layer with a null productId with 400 (productId/productType are required)', async () => {
      const thumbnail = readyThumbnail();

      const response = await request(app)
        .post('/basemaps')
        .send({
          name: 'Incomplete',
          thumbnail,
          isCurrent: false,
          isForPreview: false,
          layers: [
            {
              id: 'l1',
              order: 0,
              opacity: 1,
              source: {
                type: SourceType.CATALOG_RESOURCE,
                domain: Domain.RASTER,
                uniqueness: { productId: null, productType: ProductType.ORTHOPHOTO },
              },
            },
          ],
        });

      expect(response.status).toBe(httpStatusCodes.BAD_REQUEST);
    });

    it('should reject a catalog layer with an out-of-list productType with 400 (the OpenAPI schema now documents a known-value enum)', async () => {
      const thumbnail = readyThumbnail();

      const response = await request(app)
        .post('/basemaps')
        .send({
          name: 'Bad product type',
          thumbnail,
          isCurrent: false,
          isForPreview: false,
          layers: [
            {
              id: 'l1',
              order: 0,
              opacity: 1,
              source: {
                type: SourceType.CATALOG_RESOURCE,
                domain: Domain.RASTER,
                uniqueness: { productId: 'x', productType: 'NotARealProductType' },
              },
            },
          ],
        });

      expect(response.status).toBe(httpStatusCodes.BAD_REQUEST);
    });

    it('should still reject a catalog layer whose uniqueness values have the wrong JSON type with 400', async () => {
      const thumbnail = readyThumbnail();

      const response = await request(app)
        .post('/basemaps')
        .send({
          name: 'Malformed',
          thumbnail,
          isCurrent: false,
          isForPreview: false,
          layers: [{ id: 'l1', order: 0, opacity: 1, source: { type: 'CATALOG_RESOURCE', domain: 'RASTER', uniqueness: { productId: 12345 } } }],
        });

      expect(response.status).toBe(httpStatusCodes.BAD_REQUEST);
    });

    it('should return the layer as UNRESOLVED with null layer/capabilities when MapProxy has no matching capability', async () => {
      const basemapId = await createBasemapWithRasterLayer();
      mapServerCapabilities = [];

      const response = await requestSender.getBasemap({ pathParams: { basemapId } });

      expect(response).toSatisfyApiSpec();

      const body = response.body as { layers: { source: unknown }[] };

      expect(body.layers[0]?.source).toEqual({
        type: SourceType.CATALOG_RESOURCE,
        domain: Domain.RASTER,
        uniqueness: { productId: KNOWN_PRODUCT_ID, productType: ProductType.ORTHOPHOTO },
        status: Status.UNRESOLVED,
        layer: null,
        capabilities: null,
      });
    });

    it.each([
      [
        'an output-shaped RESOLVED source (status/layer/capabilities instead of uniqueness)',
        { type: 'CATALOG_RESOURCE', domain: 'RASTER', status: 'RESOLVED', layer: {}, capabilities: { id: 'x' } },
      ],
      [
        'an output-shaped UNRESOLVED source (status/layer/capabilities instead of uniqueness)',
        { type: 'CATALOG_RESOURCE', domain: 'RASTER', status: 'UNRESOLVED', layer: null, capabilities: null },
      ],
      ['the legacy RASTER_RESOURCE shape', { type: 'RASTER_RESOURCE', productId: 'p', productType: 'Orthophoto' }],
      ['an unsupported domain', { type: 'CATALOG_RESOURCE', domain: 'VECTOR', uniqueness: { productId: 'p', productType: 'Orthophoto' } }],
    ])('should reject a write whose layer source is %s with 400', async (_label, source) => {
      const thumbnail = readyThumbnail();

      const response = await request(app)
        .post('/basemaps')
        .send({ name: 'Bad', thumbnail, isCurrent: false, isForPreview: false, layers: [{ id: 'l1', order: 0, opacity: 1, source }] });

      expect(response.status).toBe(httpStatusCodes.BAD_REQUEST);
    });

    it('should validate an import package and report an unresolved catalog layer without persisting anything', async () => {
      const portable = {
        name: 'Imported',
        isCurrent: false,
        isForPreview: false,
        thumbnail: { file: 'thumbnail.png' },
        layers: [
          {
            id: 'l1',
            order: 0,
            opacity: 1,
            source: {
              type: SourceType.CATALOG_RESOURCE,
              domain: Domain.RASTER,
              uniqueness: { productId: 'unknown-product', productType: ProductType.ORTHOPHOTO },
            },
          },
        ],
      };

      const zip = new jsZip();
      zip.file('basemap.json', JSON.stringify(portable));
      zip.file('thumbnail.png', buildImageBuffer());
      const packageBuffer = await zip.generateAsync({ type: 'nodebuffer' });

      const response = await request(app)
        .post('/basemaps/import/validate')
        .attach('package', packageBuffer, { filename: 'basemap.zip', contentType: 'application/zip' });

      expect(response.status).toBe(httpStatusCodes.OK);

      expect(response).toSatisfyApiSpec();

      const body = response.body as { layers: Record<string, unknown>[] };

      expect(body.layers[0]).not.toHaveProperty('status');
      expect(body.layers[0]?.source).toEqual({
        type: SourceType.CATALOG_RESOURCE,
        domain: Domain.RASTER,
        uniqueness: { productId: 'unknown-product', productType: ProductType.ORTHOPHOTO },
        status: Status.UNRESOLVED,
        layer: null,
        capabilities: null,
      });

      const listResponse = await requestSender.listBasemaps();

      expect(listResponse.body).toEqual([]);
    });

    it.each([
      ['a PNG thumbnail', 'thumbnail.png', 'image/png'],
      ['a WebP thumbnail', 'thumbnail.webp', 'image/webp'],
      ['a JPEG thumbnail', 'thumbnail.jpg', 'image/jpeg'],
      ['a GIF thumbnail', 'thumbnail.gif', 'image/gif'],
      ['an AVIF thumbnail', 'thumbnail.avif', 'image/avif'],
      ['a BMP thumbnail', 'thumbnail.bmp', 'image/bmp'],
    ])('should validate an import package carrying %s, in its own format', async (_label, fileName, expectedMimeType) => {
      const thumbnailBuffer = buildImageBuffer();
      const portable = {
        name: 'Imported',
        isCurrent: false,
        isForPreview: false,
        thumbnail: { file: fileName },
        layers: [] as unknown[],
      };
      const zip = new jsZip();
      zip.file('basemap.json', JSON.stringify(portable));
      zip.file(fileName, thumbnailBuffer);
      const packageBuffer = await zip.generateAsync({ type: 'nodebuffer' });

      const response = await request(app)
        .post('/basemaps/import/validate')
        .attach('package', packageBuffer, { filename: 'basemap.zip', contentType: 'application/zip' });

      expect(response.status).toBe(httpStatusCodes.OK);
      expect(response).toSatisfyApiSpec();

      const body = response.body as { thumbnail: Record<string, unknown> };

      expect(body.thumbnail).toEqual({ url: `data:${expectedMimeType};base64,${thumbnailBuffer.toString('base64')}` });
    });

    it('should validate an import package written before the manifest dropped thumbnail width/height', async () => {
      const legacyPortable = {
        name: 'Legacy Package',
        isCurrent: false,
        isForPreview: false,
        thumbnail: { file: 'thumbnail.png', width: 128, height: 128 },
        layers: [] as unknown[],
      };
      const zip = new jsZip();
      zip.file('basemap.json', JSON.stringify(legacyPortable));
      zip.file('thumbnail.png', buildImageBuffer());
      const packageBuffer = await zip.generateAsync({ type: 'nodebuffer' });

      const response = await request(app)
        .post('/basemaps/import/validate')
        .attach('package', packageBuffer, { filename: 'basemap.zip', contentType: 'application/zip' });

      expect(response.status).toBe(httpStatusCodes.OK);
      expect(response).toSatisfyApiSpec();
      expect((response.body as { name: string }).name).toBe('Legacy Package');
      expect((response.body as { thumbnail: Record<string, unknown> }).thumbnail).toEqual({
        url: `data:image/png;base64,${buildImageBuffer().toString('base64')}`,
      });
    });

    it('should reject an import package whose basemap.json names the thumbnail as an SVG', async () => {
      const portable = { name: 'Bad Thumb', isCurrent: false, isForPreview: false, thumbnail: { file: 'thumbnail.svg' }, layers: [] as unknown[] };
      const zip = new jsZip();
      zip.file('basemap.json', JSON.stringify(portable));
      zip.file('thumbnail.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'));
      const packageBuffer = await zip.generateAsync({ type: 'nodebuffer' });

      const response = await request(app)
        .post('/basemaps/import/validate')
        .attach('package', packageBuffer, { filename: 'basemap.zip', contentType: 'application/zip' });

      expect(response.status).toBe(httpStatusCodes.BAD_REQUEST);
    });

    it('should refuse a package whose declared body length is past the limit, before reading the body', async () => {
      const oversizedBody = Buffer.alloc(UPLOAD_MAX_SIZE_BYTES + MULTIPART_ENVELOPE_ALLOWANCE_BYTES + 1024);

      const response = await request(app)
        .post('/basemaps/import/validate')
        .attach('package', oversizedBody, { filename: 'huge.zip', contentType: 'application/zip' });

      expect(response.status).toBe(httpStatusCodes.REQUEST_TOO_LONG);
      expect((response.body as { message: string }).message).toContain(String(UPLOAD_MAX_SIZE_BYTES));
    });

    it('should refuse a package one byte past the limit, through the multipart parser', async () => {
      const justOver = Buffer.alloc(UPLOAD_MAX_SIZE_BYTES + 1);

      const response = await request(app)
        .post('/basemaps/import/validate')
        .attach('package', justOver, { filename: 'over.zip', contentType: 'application/zip' });

      expect(response.status).toBe(httpStatusCodes.REQUEST_TOO_LONG);
    });

    it('should let a package exactly at the limit through to the archive reader', async () => {
      const atLimit = Buffer.alloc(UPLOAD_MAX_SIZE_BYTES);

      const response = await request(app)
        .post('/basemaps/import/validate')
        .attach('package', atLimit, { filename: 'at.zip', contentType: 'application/zip' });

      expect(response.status).toBe(httpStatusCodes.BAD_REQUEST);
    });

    it('should export a basemap and read the very same package back through import/validate', async () => {
      const basemapId = await createBasemapWithRasterLayer();
      const exportResponse = await request(app).get(`/basemaps/${basemapId}/export`).buffer(true).parse(binaryParser);

      expect(exportResponse.status).toBe(httpStatusCodes.OK);

      const importResponse = await request(app)
        .post('/basemaps/import/validate')
        .attach('package', exportResponse.body as Buffer, { filename: 'basemap.zip', contentType: 'application/zip' });

      expect(importResponse.status).toBe(httpStatusCodes.OK);
      expect(importResponse).toSatisfyApiSpec();

      const body = importResponse.body as { thumbnail: Record<string, unknown>; layers: { source: unknown }[] };

      expect(Object.keys(body.thumbnail)).toEqual(['url']);
      expect(body.thumbnail.url).toMatch(/^data:image\/png;base64,/);
      expect(body.layers[0]?.source).toMatchObject({
        type: SourceType.CATALOG_RESOURCE,
        uniqueness: { productId: KNOWN_PRODUCT_ID, productType: ProductType.ORTHOPHOTO },
      });
    });

    it('should return 404 when exporting an unknown basemap id', async () => {
      const response = await request(app).get('/basemaps/does-not-exist/export');

      expect(response.status).toBe(httpStatusCodes.NOT_FOUND);
    });

    it('should return 400 when the import package is not a valid ZIP', async () => {
      const response = await request(app)
        .post('/basemaps/import/validate')
        .attach('package', Buffer.from('not a zip'), { filename: 'basemap.zip', contentType: 'application/zip' });

      expect(response.status).toBe(httpStatusCodes.BAD_REQUEST);
    });
  });

  describe('write-path catalog resource resolution', () => {
    function catalogLayer(
      id: string,
      uniqueness: components['schemas']['rasterUniqueness']
    ): {
      id: string;
      order: number;
      opacity: number;
      source: { type: typeof SourceType.CATALOG_RESOURCE; domain: typeof Domain.RASTER; uniqueness: typeof uniqueness };
    } {
      return { id, order: 0, opacity: 1, source: { type: SourceType.CATALOG_RESOURCE, domain: Domain.RASTER, uniqueness } };
    }
    const EXISTING: components['schemas']['rasterUniqueness'] = { productId: KNOWN_PRODUCT_ID, productType: ProductType.ORTHOPHOTO };
    const NONEXISTENT: components['schemas']['rasterUniqueness'] = { productId: 'nonexistent', productType: ProductType.ORTHOPHOTO };

    it('should create a basemap whose catalog resource layer exists', async () => {
      const thumbnail = readyThumbnail();

      const response = await requestSender.createBasemap({
        requestBody: { name: 'Valid', thumbnail, isCurrent: false, isForPreview: false, layers: [catalogLayer('l1', EXISTING)] },
      });

      expect(response.status).toBe(httpStatusCodes.CREATED);
    });

    it('should reject creating a basemap whose catalog resource layer does not exist, and persist nothing', async () => {
      const thumbnail = readyThumbnail();

      const response = await requestSender.createBasemap({
        requestBody: { name: 'Invalid', thumbnail, isCurrent: false, isForPreview: false, layers: [catalogLayer('l1', NONEXISTENT)] },
      });

      expect(response.status).toBe(httpStatusCodes.BAD_REQUEST);
      expect((response.body as { message: string }).message).toContain('l1');
      expect(configServerClient.document.basemaps).toEqual([]);
    });

    it('should reject the whole write when only one of several catalog resource layers does not exist', async () => {
      const thumbnail = readyThumbnail();

      const response = await requestSender.createBasemap({
        requestBody: {
          name: 'Mixed',
          thumbnail,
          isCurrent: false,
          isForPreview: false,
          layers: [catalogLayer('l1', EXISTING), catalogLayer('l2', NONEXISTENT)],
        },
      });

      expect(response.status).toBe(httpStatusCodes.BAD_REQUEST);
      expect(configServerClient.document.basemaps).toEqual([]);
    });

    it('should reject updating a basemap with a nonexistent catalog resource, leaving the stored document untouched', async () => {
      const thumbnail = readyThumbnail();
      const createResponse = await requestSender.createBasemap({
        requestBody: { name: 'Original', thumbnail, isCurrent: false, isForPreview: false, layers: [catalogLayer('l1', EXISTING)] },
      });
      const basemapId = (createResponse.body as { id: string }).id;
      const before = structuredClone(configServerClient.document);

      const response = await requestSender.updateBasemap({
        pathParams: { basemapId },
        requestBody: { name: 'Updated', thumbnail, isCurrent: false, isForPreview: false, layers: [catalogLayer('l1', NONEXISTENT)] },
      });

      expect(response.status).toBe(httpStatusCodes.BAD_REQUEST);
      expect(configServerClient.document).toEqual(before);
    });

    it('should not introduce resolved layer records or capabilities into the persisted JSON on a successful create', async () => {
      const thumbnail = readyThumbnail();

      await requestSender.createBasemap({
        requestBody: { name: 'Clean', thumbnail, isCurrent: false, isForPreview: false, layers: [catalogLayer('l1', EXISTING)] },
      });

      const [stored] = configServerClient.document.basemaps as PersistedBasemap[];

      expect(stored?.layers).toEqual([
        { id: 'l1', order: 0, opacity: 1, source: { type: SourceType.CATALOG_RESOURCE, domain: Domain.RASTER, uniqueness: EXISTING } },
      ]);
    });

    it('should return 502, distinct from a 400, when the Raster Catalog cannot be reached', async () => {
      const thumbnail = readyThumbnail();
      const originalResolveLayers = rasterCatalogClient.resolveLayers;
      rasterCatalogClient.resolveLayers = async (uniqueness) =>
        Promise.resolve(
          uniqueness.map(() => ({ status: 'rejected', reason: new UpstreamServiceError('Raster PyCSW request failed: ECONNREFUSED') }))
        );

      const response = await requestSender.createBasemap({
        requestBody: { name: 'Unreachable', thumbnail, isCurrent: false, isForPreview: false, layers: [catalogLayer('l1', EXISTING)] },
      });

      expect(response.status).toBe(httpStatusCodes.BAD_GATEWAY);
      expect(configServerClient.document.basemaps).toEqual([]);

      rasterCatalogClient.resolveLayers = originalResolveLayers;
    });
  });
});
