import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ConfigError } from '@map-colonies/config';
import { initConfig } from '@src/common/config';

const configMock = vi.hoisted(() => vi.fn());

vi.mock(import('@map-colonies/config'), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, config: configMock };
});

const ENV_KEYS = ['CONFIG_SERVER_URL', 'CONFIG_OFFLINE_MODE', 'BASEMAP_FALLBACK_MODE'] as const;
const CONFIG_SERVER_URL = 'https://config-manager.example.com/api';

function lastOfflineMode(): unknown {
  const lastCall = configMock.mock.calls.at(-1);
  return (lastCall?.[0] as { offlineMode?: unknown } | undefined)?.offlineMode;
}

describe('initConfig', () => {
  const originalValues: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of ENV_KEYS) {
      originalValues[key] = process.env[key];
      delete process.env[key];
    }
    configMock.mockReset();
    configMock.mockResolvedValue({});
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

  describe('CONFIG_OFFLINE_MODE', () => {
    it.each([undefined, 'true', 'false'])(
      'should always pass offlineMode: true and leave CONFIG_OFFLINE_MODE=%s to the config package.',
      async (value) => {
        if (value !== undefined) {
          process.env.CONFIG_OFFLINE_MODE = value;
        }
        process.env.CONFIG_SERVER_URL = CONFIG_SERVER_URL;

        await expect(initConfig()).resolves.toBeUndefined();

        expect(lastOfflineMode()).toBe(true);
        expect(process.env.CONFIG_OFFLINE_MODE).toBe(value);
      }
    );

    it('should not require a config server url when the variable is unset.', async () => {
      await expect(initConfig()).resolves.toBeUndefined();

      expect(lastOfflineMode()).toBe(true);
    });

    it('should reject an empty value instead of letting the config package coerce it to false (online).', async () => {
      process.env.CONFIG_OFFLINE_MODE = '';
      process.env.CONFIG_SERVER_URL = CONFIG_SERVER_URL;

      await expect(initConfig()).rejects.toThrow(/invalid CONFIG_OFFLINE_MODE environment value ""/);
      expect(configMock).not.toHaveBeenCalled();
      expect(process.env.CONFIG_OFFLINE_MODE).toBe('');
    });

    it('should report the config package validation messages for an invalid value.', async () => {
      process.env.CONFIG_OFFLINE_MODE = 'TRUE';
      configMock.mockRejectedValue(
        new ConfigError('optionValidationError', 'An error occurred while validating the given options', [
          { message: "'offlineMode' property type must be boolean", path: '{base}.offlineMode', context: { errorType: 'type' } },
        ])
      );

      await expect(initConfig()).rejects.toThrow(
        /from the local configuration files - optionValidationError: .+\('offlineMode' property type must be boolean\)/
      );
    });
  });

  describe('CONFIG_SERVER_URL', () => {
    it('should fail with an actionable message when offline mode is disabled and no config server url is set.', async () => {
      process.env.CONFIG_OFFLINE_MODE = 'false';

      await expect(initConfig()).rejects.toThrow(/CONFIG_OFFLINE_MODE is disabled but CONFIG_SERVER_URL is not set/);
      expect(configMock).not.toHaveBeenCalled();
    });

    it('should treat a blank config server url as unset without modifying it.', async () => {
      process.env.CONFIG_OFFLINE_MODE = 'false';
      process.env.CONFIG_SERVER_URL = '  ';

      await expect(initConfig()).rejects.toThrow(/CONFIG_OFFLINE_MODE is disabled but CONFIG_SERVER_URL is not set/);
      expect(process.env.CONFIG_SERVER_URL).toBe('  ');
    });

    it('should explain a non-JSON answer from the config server instead of leaking the json parsing error.', async () => {
      process.env.CONFIG_OFFLINE_MODE = 'false';
      process.env.CONFIG_SERVER_URL = CONFIG_SERVER_URL;
      configMock.mockRejectedValue(new SyntaxError(`Unexpected token '<', "<!DOCTYPE "... is not valid JSON`));

      await expect(initConfig()).rejects.toThrow(
        new RegExp(`the config server at "${CONFIG_SERVER_URL}" answered with a non-JSON body.+points at the config manager API`, 'su')
      );
    });

    it('should report the response details of a failed config server request.', async () => {
      process.env.CONFIG_OFFLINE_MODE = 'false';
      process.env.CONFIG_SERVER_URL = CONFIG_SERVER_URL;
      configMock.mockRejectedValue(
        new ConfigError('httpResponseError', 'Config with given name and version was not found', {
          statusCode: 404,
          headers: { 'content-type': 'application/json; charset=utf-8' },
          body: '{"message":"Config not found"}',
        })
      );

      await expect(initConfig()).rejects.toThrow(
        /httpResponseError: Config with given name and version was not found \(status=404, contentType=application\/json; charset=utf-8, body=\{"message":"Config not found"\}\)/
      );
    });
  });

  describe('independence from BASEMAP_FALLBACK_MODE', () => {
    it.each([
      { offlineMode: undefined, fallbackMode: 'true' },
      { offlineMode: undefined, fallbackMode: 'false' },
      { offlineMode: 'true', fallbackMode: 'true' },
      { offlineMode: 'true', fallbackMode: 'false' },
      { offlineMode: 'false', fallbackMode: 'true' },
      { offlineMode: 'false', fallbackMode: 'false' },
    ])(
      'should initialize identically for CONFIG_OFFLINE_MODE=$offlineMode and BASEMAP_FALLBACK_MODE=$fallbackMode.',
      async ({ offlineMode, fallbackMode }) => {
        if (offlineMode !== undefined) {
          process.env.CONFIG_OFFLINE_MODE = offlineMode;
        }
        process.env.BASEMAP_FALLBACK_MODE = fallbackMode;
        process.env.CONFIG_SERVER_URL = CONFIG_SERVER_URL;

        await expect(initConfig()).resolves.toBeUndefined();

        expect(lastOfflineMode()).toBe(true);
        expect(process.env.CONFIG_OFFLINE_MODE).toBe(offlineMode);
        expect(process.env.BASEMAP_FALLBACK_MODE).toBe(fallbackMode);
      }
    );
  });
});
