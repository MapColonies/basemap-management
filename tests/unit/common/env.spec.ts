import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { getBasemapManagementEnv } from '@src/common/env';
import { getConfig, initConfig } from '@src/common/config';

const SECRET = 'super-secret-token-value';
const ENV_KEYS = [
  'NODE_CONFIG_DIR',
  'CONFIG_MANAGEMENT_URL',
  'CONFIG_BASEMAPS_NAME',
  'CONFIG_BASEMAPS_SCHEMA_ID',
  'RASTER_CATALOG_URL',
  'MAP_SERVER_URL',
  'ACCESS_TOKEN_ATTRIBUTE_NAME',
  'ACCESS_TOKEN_INJECTION_TYPE',
  'ACCESS_TOKEN_TOKEN_VALUE',
  'IMPORT_PACKAGE_MAX_SIZE_BYTES',
  'BASEMAP_FALLBACK_MODE',
  'BASEMAP_FALLBACK_STORAGE_PATH',
  'BASE_MAPS',
] as const;

function validConfig(): Record<string, unknown> {
  return {
    configServer: { url: 'http://config-server', configName: 'basemaps', schemaId: 'https://example.com/schema' },
    rasterCatalog: { url: 'http://raster-catalog', exposureType: 'ROUTE' },
    mapServer: { url: 'http://mapproxy', exposureType: 'ROUTE' },
    accessToken: { attributeName: 'token', injectionType: 'queryParam', tokenValue: SECRET },
    uploadLimits: { importPackageMaxSizeBytes: 456 },
    fallback: { storagePath: '/data/basemaps/basemaps.json' },
    baseMaps: { basemaps: [] },
  };
}

function fromConfig(config: Record<string, unknown>): ReturnType<typeof getBasemapManagementEnv> {
  return getBasemapManagementEnv({ getAll: () => config as never });
}

describe('getBasemapManagementEnv', () => {
  const originalValues: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of ENV_KEYS) {
      originalValues[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (originalValues[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = originalValues[key];
      }
    }
  });

  describe('validation', () => {
    it('returns the validated config values', () => {
      expect(fromConfig(validConfig())).toEqual({ ...validConfig(), fallbackMode: false });
    });

    it('coerces a numeric size-limit string (env vars are strings)', () => {
      const config = { ...validConfig(), uploadLimits: { importPackageMaxSizeBytes: '789' } };

      expect(fromConfig(config).uploadLimits.importPackageMaxSizeBytes).toBe(789);
    });

    it.each([
      ['a non-numeric size limit', { uploadLimits: { importPackageMaxSizeBytes: 'not-a-number' } }, /uploadLimits\.importPackageMaxSizeBytes/],
      ['an unknown exposure type', { mapServer: { url: 'http://mapproxy', exposureType: 'PUBLIC' } }, /mapServer\.exposureType/],
      [
        'an unknown token injection type',
        { accessToken: { attributeName: 'token', injectionType: 'cookie', tokenValue: SECRET } },
        /accessToken\.injectionType: must be "header" or "queryParam"/,
      ],
      ['a missing mapServer section', { mapServer: undefined }, /mapServer: Required/],
      ['a missing fallback section', { fallback: undefined }, /fallback: Required/],
      ['a non-array baseMaps.basemaps', { baseMaps: { basemaps: 'nope' } }, /baseMaps\.basemaps/],
    ])('fails with a clear error for %s, without echoing the token', (_case, override, expectedMessage) => {
      const error = (() => {
        try {
          fromConfig({ ...validConfig(), ...override });
        } catch (err) {
          return err as Error;
        }
        throw new Error('expected getBasemapManagementEnv to throw');
      })();

      expect(error.message).toMatch(/^invalid basemap-management configuration - /);
      expect(error.message).toMatch(expectedMessage);
      expect(error.message).not.toContain(SECRET);
    });
  });

  describe('loading through @map-colonies/config (config files + env overrides)', () => {
    let configDir: string;

    beforeEach(() => {
      configDir = mkdtempSync(path.join(tmpdir(), 'bmm-config-'));
      cpSync(path.resolve('config'), configDir, { recursive: true });
      writeFileSync(
        path.join(configDir, 'local-test.json'),
        JSON.stringify({ mapServer: { url: 'http://mapproxy-from-file/api/raster/v1' }, accessToken: { tokenValue: SECRET } })
      );
      process.env.NODE_CONFIG_DIR = configDir;
    });

    afterEach(() => {
      rmSync(configDir, { recursive: true, force: true });
    });

    it('reads values from the config files', async () => {
      const defaults = JSON.parse(readFileSync(path.join(configDir, 'default.json'), 'utf8')) as {
        configServer: unknown;
        uploadLimits: { importPackageMaxSizeBytes: number };
        baseMaps: { basemaps: unknown[] };
        fallback: { storagePath: string };
      };
      await initConfig(true);

      const env = getBasemapManagementEnv(getConfig());

      expect(env.mapServer).toEqual({ url: 'http://mapproxy-from-file/api/raster/v1', exposureType: 'ROUTE' });
      expect(env.accessToken).toEqual({ attributeName: 'token', injectionType: 'queryParam', tokenValue: SECRET });
      expect(env.configServer).toEqual(defaults.configServer);
      expect(env.uploadLimits.importPackageMaxSizeBytes).toBe(defaults.uploadLimits.importPackageMaxSizeBytes);
      expect(env.baseMaps).toEqual({ basemaps: [] });
      expect(env.fallback).toEqual(defaults.fallback);
    });

    it('lets environment variables override the config files', async () => {
      process.env.CONFIG_MANAGEMENT_URL = 'http://config-server';
      process.env.CONFIG_BASEMAPS_NAME = 'basemaps-test';
      process.env.CONFIG_BASEMAPS_SCHEMA_ID = 'https://example.com/schema';
      process.env.RASTER_CATALOG_URL = 'http://raster-catalog';
      process.env.MAP_SERVER_URL = 'http://mapproxy-from-env';
      process.env.ACCESS_TOKEN_ATTRIBUTE_NAME = 'access';
      process.env.ACCESS_TOKEN_INJECTION_TYPE = 'header';
      process.env.ACCESS_TOKEN_TOKEN_VALUE = 'token-from-env';
      process.env.IMPORT_PACKAGE_MAX_SIZE_BYTES = '456';
      process.env.BASEMAP_FALLBACK_STORAGE_PATH = '/var/basemaps/custom.json';
      process.env.BASE_MAPS = JSON.stringify({ basemaps: [{ id: 'from-env' }] });
      await initConfig(true);

      expect(getBasemapManagementEnv(getConfig())).toEqual({
        configServer: { url: 'http://config-server', configName: 'basemaps-test', schemaId: 'https://example.com/schema' },
        rasterCatalog: { url: 'http://raster-catalog', exposureType: 'ROUTE' },
        mapServer: { url: 'http://mapproxy-from-env', exposureType: 'ROUTE' },
        accessToken: { attributeName: 'access', injectionType: 'header', tokenValue: 'token-from-env' },
        uploadLimits: { importPackageMaxSizeBytes: 456 },
        fallback: { storagePath: '/var/basemaps/custom.json' },
        baseMaps: { basemaps: [{ id: 'from-env' }] },
        fallbackMode: false,
      });
    });

    it('ignores an empty environment variable (node-config semantics), keeping the file value', async () => {
      process.env.MAP_SERVER_URL = '';
      await initConfig(true);

      expect(getBasemapManagementEnv(getConfig()).mapServer.url).toBe('http://mapproxy-from-file/api/raster/v1');
    });

    it('does not read BASEMAP_FALLBACK_MODE from the config files', async () => {
      writeFileSync(path.join(configDir, 'local-test.json'), JSON.stringify({ fallbackMode: true }));
      await initConfig(true);

      expect(getBasemapManagementEnv(getConfig()).fallbackMode).toBe(false);
    });

    it('fails startup with a clear error when BASE_MAPS is not valid JSON', async () => {
      process.env.BASE_MAPS = '{not valid json';

      await expect(initConfig(true)).rejects.toThrow(/__format parser error in BASE_MAPS/);
    });
  });

  describe('BASEMAP_FALLBACK_MODE (raw environment variable)', () => {
    it('is disabled when unset', () => {
      expect(fromConfig(validConfig()).fallbackMode).toBe(false);
    });

    it('is disabled when explicitly "false"', () => {
      process.env.BASEMAP_FALLBACK_MODE = 'false';

      expect(fromConfig(validConfig()).fallbackMode).toBe(false);
    });

    it('is enabled only by an explicit "true"', () => {
      process.env.BASEMAP_FALLBACK_MODE = 'true';

      expect(fromConfig(validConfig()).fallbackMode).toBe(true);
    });

    it.each(['', 'TRUE', '1', 'yes', ' true'])('fails startup for the malformed value %j instead of guessing', (value) => {
      process.env.BASEMAP_FALLBACK_MODE = value;

      expect(() => fromConfig(validConfig())).toThrow(/invalid BASEMAP_FALLBACK_MODE/);
    });
  });
});
