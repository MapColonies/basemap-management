import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ConfigError } from '@map-colonies/config';
import { initConfig } from '@src/common/config';

const configMock = vi.hoisted(() => vi.fn());

vi.mock(import('@map-colonies/config'), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, config: configMock };
});

const ENV_KEYS = ['CONFIG_SERVER_URL', 'CONFIG_MANAGEMENT_URL', 'CONFIG_OFFLINE_MODE'] as const;
const CONFIG_MANAGER_URL = 'https://config-manager.example.com';

function lastConfigServerUrl(): unknown {
  const lastCall = configMock.mock.calls.at(-1);
  return (lastCall?.[0] as { configServerUrl?: unknown } | undefined)?.configServerUrl;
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

  it('should fail with an actionable message when no config server url is configured and offline mode is off.', async () => {
    await expect(initConfig()).rejects.toThrow(/neither CONFIG_SERVER_URL nor CONFIG_MANAGEMENT_URL is set/);
    expect(configMock).not.toHaveBeenCalled();
  });

  it('should derive the config server url from CONFIG_MANAGEMENT_URL.', async () => {
    process.env.CONFIG_MANAGEMENT_URL = `${CONFIG_MANAGER_URL}/`;

    await initConfig();

    expect(lastConfigServerUrl()).toBe(`${CONFIG_MANAGER_URL}/api`);
  });

  it('should prefer an explicit CONFIG_SERVER_URL over CONFIG_MANAGEMENT_URL.', async () => {
    process.env.CONFIG_MANAGEMENT_URL = CONFIG_MANAGER_URL;
    process.env.CONFIG_SERVER_URL = 'http://localhost:8080/api';

    await initConfig();

    expect(lastConfigServerUrl()).toBe('http://localhost:8080/api');
  });

  it('should not require a config server url in offline mode.', async () => {
    await initConfig(true);

    expect(lastConfigServerUrl()).toBeUndefined();
  });

  it('should treat CONFIG_OFFLINE_MODE=true as offline mode.', async () => {
    process.env.CONFIG_OFFLINE_MODE = 'true';

    await expect(initConfig()).resolves.toBeUndefined();
  });

  it('should explain a non-JSON answer from the config server instead of leaking the json parsing error.', async () => {
    process.env.CONFIG_MANAGEMENT_URL = CONFIG_MANAGER_URL;
    configMock.mockRejectedValue(new SyntaxError(`Unexpected token '<', "<!DOCTYPE "... is not valid JSON`));

    await expect(initConfig()).rejects.toThrow(
      new RegExp(`the config server at "${CONFIG_MANAGER_URL}/api" answered with a non-JSON body.+points at the config manager API`, 'su')
    );
  });

  it('should report the response details of a failed config server request.', async () => {
    process.env.CONFIG_SERVER_URL = `${CONFIG_MANAGER_URL}/api`;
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
