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
    it('should default to offline mode and not require a config server url when the variable is unset.', async () => {
      await expect(initConfig()).resolves.toBeUndefined();

      expect(lastOfflineMode()).toBe(true);
    });

    it('should initialize from the local configuration files when it is explicitly "true".', async () => {
      process.env.CONFIG_OFFLINE_MODE = 'true';

      await expect(initConfig()).resolves.toBeUndefined();

      expect(lastOfflineMode()).toBe(true);
    });

    it('should initialize remotely when it is explicitly "false" and a config server url is set.', async () => {
      process.env.CONFIG_OFFLINE_MODE = 'false';
      process.env.CONFIG_SERVER_URL = CONFIG_SERVER_URL;

      await expect(initConfig()).resolves.toBeUndefined();

      expect(lastOfflineMode()).toBe(false);
    });

    it('should treat a blank value as unset and remove it, so the config package does not fail to coerce it.', async () => {
      process.env.CONFIG_OFFLINE_MODE = '   ';

      await expect(initConfig()).resolves.toBeUndefined();

      expect(lastOfflineMode()).toBe(true);
      expect(process.env.CONFIG_OFFLINE_MODE).toBe('true');
    });

    it.each(['TRUE', 'False', '1', 'yes'])('should reject the unsupported value "%s" instead of reading it as "not true".', async (value) => {
      process.env.CONFIG_OFFLINE_MODE = value;

      await expect(initConfig()).rejects.toThrow(/invalid CONFIG_OFFLINE_MODE environment value/);
      expect(configMock).not.toHaveBeenCalled();
    });

    it('should let an explicit caller argument win over the environment, and align the environment with it.', async () => {
      process.env.CONFIG_OFFLINE_MODE = 'true';
      process.env.CONFIG_SERVER_URL = CONFIG_SERVER_URL;

      await initConfig(false);

      expect(lastOfflineMode()).toBe(false);
      expect(process.env.CONFIG_OFFLINE_MODE).toBe('false');
    });

    it('should not require a config server url when offline mode is requested by the caller.', async () => {
      await initConfig(true);

      expect(lastOfflineMode()).toBe(true);
      expect(process.env.CONFIG_OFFLINE_MODE).toBe('true');
    });
  });

  describe('CONFIG_SERVER_URL', () => {
    it('should fail with an actionable message when offline mode is disabled and no config server url is set.', async () => {
      process.env.CONFIG_OFFLINE_MODE = 'false';

      await expect(initConfig()).rejects.toThrow(/CONFIG_OFFLINE_MODE is disabled but CONFIG_SERVER_URL is not set/);
      expect(configMock).not.toHaveBeenCalled();
    });

    it('should treat a blank config server url as unset.', async () => {
      process.env.CONFIG_OFFLINE_MODE = 'false';
      process.env.CONFIG_SERVER_URL = '  ';

      await expect(initConfig()).rejects.toThrow(/CONFIG_OFFLINE_MODE is disabled but CONFIG_SERVER_URL is not set/);
      expect(process.env.CONFIG_SERVER_URL).toBeUndefined();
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
      { offlineMode: undefined, fallbackMode: 'true', expected: true },
      { offlineMode: undefined, fallbackMode: 'false', expected: true },
      { offlineMode: 'true', fallbackMode: 'true', expected: true },
      { offlineMode: 'true', fallbackMode: 'false', expected: true },
      { offlineMode: 'false', fallbackMode: 'true', expected: false },
      { offlineMode: 'false', fallbackMode: 'false', expected: false },
    ])(
      'should resolve offline mode to $expected for CONFIG_OFFLINE_MODE=$offlineMode and BASEMAP_FALLBACK_MODE=$fallbackMode.',
      async ({ offlineMode, fallbackMode, expected }) => {
        if (offlineMode !== undefined) {
          process.env.CONFIG_OFFLINE_MODE = offlineMode;
        }
        process.env.BASEMAP_FALLBACK_MODE = fallbackMode;
        process.env.CONFIG_SERVER_URL = CONFIG_SERVER_URL;

        await expect(initConfig()).resolves.toBeUndefined();

        expect(lastOfflineMode()).toBe(expected);
      }
    );
  });
});
