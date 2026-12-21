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
  'UPLOAD_MAX_SIZE_BYTES',
  'FALLBACK_MODE',
  'FALLBACK_STORAGE_PATH',
  'BASE_MAPS',
] as const;

function validConfig(): Record<string, unknown> {
  return {
    configServer: { url: 'http://config-server', configName: 'basemaps', schemaId: 'https://example.com/schema' },
    rasterCatalog: { url: 'http://raster-catalog', exposureType: 'ROUTE' },
    mapServer: { url: 'http://mapproxy', exposureType: 'ROUTE' },
    accessToken: { attributeName: 'token', injectionType: 'queryParam', tokenValue: SECRET },
    uploadLimits: { maxSizeBytes: 456 },
    fallback: { storagePath: '/data/basemaps/basemaps.json', basemaps: [] },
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
    it('should return the validated config values', () => {
      expect(fromConfig(validConfig())).toEqual({ ...validConfig(), fallbackMode: false });
    });

    it('should coerce a numeric size-limit string (env vars are strings)', () => {
      const config = { ...validConfig(), uploadLimits: { maxSizeBytes: '789' } };

      expect(fromConfig(config).uploadLimits.maxSizeBytes).toBe(789);
    });

    it.each([
      ['a non-numeric size limit', { uploadLimits: { maxSizeBytes: 'not-a-number' } }, /uploadLimits\.maxSizeBytes/],
      ['an unknown exposure type', { mapServer: { url: 'http://mapproxy', exposureType: 'PUBLIC' } }, /mapServer\.exposureType/],
      [
        'an unknown token injection type',
        { accessToken: { attributeName: 'token', injectionType: 'cookie', tokenValue: SECRET } },
        /accessToken\.injectionType: must be "header" or "queryParam"/,
      ],
      ['a missing mapServer section', { mapServer: undefined }, /mapServer: Required/],
      ['a fallback section without storagePath', { fallback: { basemaps: [] } }, /fallback\.storagePath: Required/],
      ['a fallback section without basemaps', { fallback: { storagePath: '/data/basemaps/basemaps.json' } }, /fallback\.basemaps: Required/],
      ['a non-array fallback.basemaps', { fallback: { storagePath: '/data/basemaps/basemaps.json', basemaps: 'nope' } }, /fallback\.basemaps/],
    ])('should fail with a clear error for %s, without echoing the token', (_case, override, expectedMessage) => {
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

    it('should read values from the config files', async () => {
      const defaults = JSON.parse(readFileSync(path.join(configDir, 'default.json'), 'utf8')) as {
        configServer: unknown;
        uploadLimits: { maxSizeBytes: number };
      };
      await initConfig();

      const env = getBasemapManagementEnv(getConfig());

      expect(env.mapServer).toEqual({ url: 'http://mapproxy-from-file/api/raster/v1', exposureType: 'ROUTE' });
      expect(env.accessToken).toEqual({ attributeName: 'token', injectionType: 'queryParam', tokenValue: SECRET });
      expect(env.configServer).toEqual(defaults.configServer);
      expect(env.uploadLimits.maxSizeBytes).toBe(defaults.uploadLimits.maxSizeBytes);
      expect(env.fallback).toBeUndefined();
    });

    it('should let environment variables override the config files', async () => {
      process.env.CONFIG_MANAGEMENT_URL = 'http://config-server';
      process.env.CONFIG_BASEMAPS_NAME = 'basemaps-test';
      process.env.CONFIG_BASEMAPS_SCHEMA_ID = 'https://example.com/schema';
      process.env.RASTER_CATALOG_URL = 'http://raster-catalog';
      process.env.MAP_SERVER_URL = 'http://mapproxy-from-env';
      process.env.ACCESS_TOKEN_ATTRIBUTE_NAME = 'access';
      process.env.ACCESS_TOKEN_INJECTION_TYPE = 'header';
      process.env.ACCESS_TOKEN_TOKEN_VALUE = 'token-from-env';
      process.env.UPLOAD_MAX_SIZE_BYTES = '456';
      process.env.FALLBACK_STORAGE_PATH = '/var/basemaps/custom.json';
      process.env.BASE_MAPS = JSON.stringify([{ id: 'from-env' }]);
      await initConfig();

      expect(getBasemapManagementEnv(getConfig())).toEqual({
        configServer: { url: 'http://config-server', configName: 'basemaps-test', schemaId: 'https://example.com/schema' },
        rasterCatalog: { url: 'http://raster-catalog', exposureType: 'ROUTE' },
        mapServer: { url: 'http://mapproxy-from-env', exposureType: 'ROUTE' },
        accessToken: { attributeName: 'access', injectionType: 'header', tokenValue: 'token-from-env' },
        uploadLimits: { maxSizeBytes: 456 },
        fallback: { storagePath: '/var/basemaps/custom.json', basemaps: [{ id: 'from-env' }] },
        fallbackMode: false,
      });
    });

    it('should ignore an empty environment variable (node-config semantics), keeping the file value', async () => {
      process.env.MAP_SERVER_URL = '';
      await initConfig();

      expect(getBasemapManagementEnv(getConfig()).mapServer.url).toBe('http://mapproxy-from-file/api/raster/v1');
    });

    it('should not read FALLBACK_MODE from the config files', async () => {
      writeFileSync(path.join(configDir, 'local-test.json'), JSON.stringify({ fallbackMode: true }));
      await initConfig();

      expect(getBasemapManagementEnv(getConfig()).fallbackMode).toBe(false);
    });

    it('should fail startup with a clear error when BASE_MAPS is not valid JSON', async () => {
      process.env.BASE_MAPS = '{not valid json';

      await expect(initConfig()).rejects.toThrow(/__format parser error in BASE_MAPS/);
    });
  });

  describe('FALLBACK_MODE (raw environment variable)', () => {
    it('should be disabled when unset', () => {
      expect(fromConfig(validConfig()).fallbackMode).toBe(false);
    });

    it('should be disabled when explicitly "false"', () => {
      process.env.FALLBACK_MODE = 'false';

      expect(fromConfig(validConfig()).fallbackMode).toBe(false);
    });

    it('should accept an absent fallback section, in either mode', () => {
      const withoutFallback = validConfig();
      delete withoutFallback.fallback;

      expect(fromConfig(withoutFallback).fallback).toBeUndefined();

      process.env.FALLBACK_MODE = 'true';

      expect(fromConfig(withoutFallback)).toEqual({ ...withoutFallback, fallbackMode: true });
    });

    it('should be enabled only by an explicit "true"', () => {
      process.env.FALLBACK_MODE = 'true';

      expect(fromConfig(validConfig()).fallbackMode).toBe(true);
    });

    it.each(['', 'TRUE', '1', 'yes', ' true'])('should fail startup for the malformed value %j instead of guessing', (value) => {
      process.env.FALLBACK_MODE = value;

      expect(() => fromConfig(validConfig())).toThrow(/invalid FALLBACK_MODE/);
    });
  });
});
