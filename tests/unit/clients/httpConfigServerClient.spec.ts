/* eslint-disable @typescript-eslint/require-await */
import { jsLogger } from '@map-colonies/js-logger';
import { describe, beforeEach, afterEach, it, expect, vi } from 'vitest';
import { HttpConfigServerClient } from '@src/clients/configServer/httpConfigServerClient';
import type { IBasemapManagementEnv } from '@src/common/env';

const TEST_ENV: IBasemapManagementEnv = {
  configServer: { url: 'http://config-server/api', configName: 'basemaps', schemaId: 'https://mapcolonies.com/common/basemaps/v1' },
  rasterCatalog: { url: '', exposureType: 'SERVICE' },
  mapServer: { url: '', exposureType: 'SERVICE' },
  accessToken: { attributeName: 'token', injectionType: 'queryParam', tokenValue: '' },
  uploadLimits: { maxSizeBytes: 1 },
  fallbackMode: false,
  fallback: { storagePath: '/tmp/basemaps.json', basemaps: [] },
};

describe('HttpConfigServerClient', () => {
  let client: HttpConfigServerClient;

  beforeEach(async () => {
    client = new HttpConfigServerClient(TEST_ENV, await jsLogger({ enabled: false }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('#getLatest', () => {
    it('should compose the URL from the origin-only base + /api/config, with the confirmed query params', async () => {
      const fetchMock = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ configs: [] }), { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);

      await client.getLatest();

      const [requestInput] = fetchMock.mock.calls[0] ?? [];
      const requestedUrl = new URL((requestInput as URL).toString());

      expect(requestedUrl.origin + requestedUrl.pathname).toBe('http://config-server/api/config');
      expect(requestedUrl.searchParams.get('config_name')).toBe('basemaps');
      expect(requestedUrl.searchParams.get('schema_id')).toBe('https://mapcolonies.com/common/basemaps/v1');
      expect(requestedUrl.searchParams.get('version')).toBe('latest');
    });

    it('should parse the confirmed { configs: [...] } envelope and find the matching configName', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(
          async () => new Response(JSON.stringify({ configs: [{ configName: 'basemaps', config: { basemaps: [] }, version: 3 }] }), { status: 200 })
        )
      );

      const result = await client.getLatest();

      expect(result).toEqual({ document: { basemaps: [] }, version: 3 });
    });

    it('should ignore configs entries for a different configName', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(
          async () =>
            new Response(JSON.stringify({ configs: [{ configName: 'something-else', config: { basemaps: [{ id: 'x' }] } }] }), { status: 200 })
        )
      );

      const result = await client.getLatest();

      expect(result).toEqual({ document: { basemaps: [] }, version: undefined });
    });

    it('should leave version undefined when the matching entry has no version field', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(JSON.stringify({ configs: [{ configName: 'basemaps', config: { basemaps: [] } }] }), { status: 200 }))
      );

      const result = await client.getLatest();

      expect(result).toEqual({ document: { basemaps: [] }, version: undefined });
    });

    it('should return an empty list with version undefined when no document exists yet (404)', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(null, { status: 404 }))
      );

      const result = await client.getLatest();

      expect(result).toEqual({ document: { basemaps: [] }, version: undefined });
    });

    it('should throw UpstreamServiceError on a non-ok, non-404 status', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(null, { status: 500 }))
      );

      await expect(client.getLatest()).rejects.toMatchObject({ statusCode: 502 });
    });

    it('should throw UpstreamServiceError when the network request itself fails', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Promise.reject(new Error('ECONNREFUSED')))
      );

      await expect(client.getLatest()).rejects.toMatchObject({ statusCode: 502 });
    });

    it('should throw UpstreamServiceError when the response body has no "configs" array', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(JSON.stringify({ notConfigs: [] }), { status: 200 }))
      );

      await expect(client.getLatest()).rejects.toMatchObject({ statusCode: 502 });
    });
  });

  describe('#save', () => {
    it('should post to the origin-only base + /api/config with the confirmed body shape, carrying the base (latest) version', async () => {
      const fetchMock = vi.fn<typeof fetch>(async () => new Response(null, { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);

      await client.save({ basemaps: [] }, 2);

      const [url, init] = fetchMock.mock.calls[0] ?? [];

      expect(url).toBe('http://config-server/api/config');
      expect(JSON.parse((init as RequestInit).body as string)).toEqual({
        configName: 'basemaps',
        schemaId: 'https://mapcolonies.com/common/basemaps/v1',
        version: 2,
        config: { basemaps: [] },
      });
    });

    it('should post version 1 when the config does not exist yet', async () => {
      const fetchMock = vi.fn<typeof fetch>(async () => new Response(null, { status: 201 }));
      vi.stubGlobal('fetch', fetchMock);

      await client.save({ basemaps: [] }, undefined);

      const [, init] = fetchMock.mock.calls[0] ?? [];

      expect(JSON.parse((init as RequestInit).body as string)).toMatchObject({ version: 1 });
    });

    it('should resolve with the next version on a successful write', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(null, { status: 200 }))
      );

      const result = await client.save({ basemaps: [] }, 2);

      expect(result).toEqual({ version: 3 });
    });

    it('should start at version 1 when there is no previous version', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(null, { status: 200 }))
      );

      const result = await client.save({ basemaps: [] }, undefined);

      expect(result).toEqual({ version: 1 });
    });

    it('should throw UpstreamServiceError on a non-ok status', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(null, { status: 500 }))
      );

      await expect(client.save({ basemaps: [] }, 1)).rejects.toMatchObject({ statusCode: 502 });
    });

    it('should throw ConflictError when config-server rejects the base version as stale', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(null, { status: 409 }))
      );

      await expect(client.save({ basemaps: [] }, 1)).rejects.toMatchObject({
        statusCode: 409,
        message: expect.stringContaining('version 1 is no longer the latest') as unknown as string,
      });
    });

    it('should throw UpstreamServiceError when the network request itself fails', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Promise.reject(new Error('ECONNREFUSED')))
      );

      await expect(client.save({ basemaps: [] }, 1)).rejects.toMatchObject({ statusCode: 502 });
    });
  });
});
