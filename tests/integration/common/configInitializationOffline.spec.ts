import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, beforeAll, afterAll, beforeEach, it, expect } from 'vitest';
import type * as configModule from '@src/common/config';

const LOCAL_LOG_LEVEL = 'info';

let server: http.Server;
let requestedPaths: string[] = [];
let initConfig: typeof configModule.initConfig;
let getConfig: typeof configModule.getConfig;

describe('offline configuration initialization', () => {
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      requestedPaths.push(new URL(req.url ?? '/', 'http://localhost').pathname);
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ message: 'the config server must not be contacted in offline mode' }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    delete process.env.LOG_LEVEL;
    delete process.env.CONFIG_OFFLINE_MODE;
    process.env.CONFIG_SERVER_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
    ({ initConfig, getConfig } = await import('../../../src/common/config.ts'));
  });

  beforeEach(() => {
    requestedPaths = [];
    delete process.env.BASEMAP_FALLBACK_MODE;
  });

  afterAll(async () => {
    delete process.env.CONFIG_OFFLINE_MODE;
    delete process.env.CONFIG_SERVER_URL;
    delete process.env.BASEMAP_FALLBACK_MODE;
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  });

  it('should default to offline initialization when CONFIG_OFFLINE_MODE is unset.', async () => {
    delete process.env.CONFIG_OFFLINE_MODE;

    await initConfig();

    expect(getConfig().get('telemetry.logger.level')).toBe(LOCAL_LOG_LEVEL);
    expect(requestedPaths).toStrictEqual([]);
  });

  it('should stay local when CONFIG_OFFLINE_MODE is explicitly "true".', async () => {
    process.env.CONFIG_OFFLINE_MODE = 'true';

    await initConfig();

    expect(getConfig().get('telemetry.logger.level')).toBe(LOCAL_LOG_LEVEL);
    expect(requestedPaths).toStrictEqual([]);
  });

  it('should fail explicitly on an empty CONFIG_OFFLINE_MODE instead of silently going online.', async () => {
    process.env.CONFIG_OFFLINE_MODE = '';

    await expect(initConfig()).rejects.toThrow(/invalid CONFIG_OFFLINE_MODE environment value ""/);
    expect(requestedPaths).toStrictEqual([]);
  });

  it.each(['true', 'false'])('should stay local regardless of BASEMAP_FALLBACK_MODE=%s.', async (fallbackMode) => {
    process.env.CONFIG_OFFLINE_MODE = 'true';
    process.env.BASEMAP_FALLBACK_MODE = fallbackMode;

    await initConfig();

    expect(getConfig().get('telemetry.logger.level')).toBe(LOCAL_LOG_LEVEL);
    expect(requestedPaths).toStrictEqual([]);
    expect(process.env.BASEMAP_FALLBACK_MODE).toBe(fallbackMode);
  });
});
