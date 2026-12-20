import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, beforeAll, afterAll, beforeEach, it, expect } from 'vitest';
import { commonBoilerplateV3 } from '@map-colonies/schemas';
import type * as configModule from '@src/common/config';

const CONFIG_NAME = 'basemap-management';
const API_PREFIX = '/api';
const SERVER_VERSION = '2.0.0';
const SCHEMAS_PACKAGE_VERSION = '99.0.0';
const REMOTE_LOG_LEVEL = 'debug';

let server: http.Server;
let baseUrl: string;
let requestedPaths: string[] = [];
let documentRegistered = true;
let initConfig: typeof configModule.initConfig;
let getConfig: typeof configModule.getConfig;

function createConfigServerFixture(): http.Server {
  return http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    requestedPaths.push(url.pathname);

    if (url.pathname === `${API_PREFIX}/capabilities`) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ serverVersion: SERVER_VERSION, schemasPackageVersion: SCHEMAS_PACKAGE_VERSION, pubSubEnabled: false }));
      return;
    }

    const configMatch = /^\/api\/config\/(?<name>[^/]+)\/(?<version>[^/]+)$/u.exec(url.pathname);
    if (configMatch?.groups !== undefined) {
      if (!documentRegistered) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ message: `config ${configMatch.groups.name} not found` }));
        return;
      }

      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          configName: configMatch.groups.name,
          schemaId: commonBoilerplateV3.$id,
          version: 1,
          config: { telemetry: { logger: { level: REMOTE_LOG_LEVEL } } },
          createdAt: 0,
          createdBy: 'integration-test',
        })
      );
      return;
    }

    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ message: 'not found' }));
  });
}

describe('online configuration initialization', () => {
  beforeAll(async () => {
    server = createConfigServerFixture();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}${API_PREFIX}`;

    delete process.env.LOG_LEVEL;
    process.env.CONFIG_OFFLINE_MODE = 'false';
    process.env.CONFIG_SERVER_URL = baseUrl;
    ({ initConfig, getConfig } = await import('../../../src/common/config.ts'));
  });

  beforeEach(() => {
    requestedPaths = [];
    documentRegistered = true;
    delete process.env.BASEMAP_FALLBACK_MODE;
  });

  afterAll(async () => {
    delete process.env.CONFIG_OFFLINE_MODE;
    delete process.env.CONFIG_SERVER_URL;
    delete process.env.BASEMAP_FALLBACK_MODE;
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  });

  it('should initialize from the config server and let the remote document override the local files.', async () => {
    await initConfig();

    expect(getConfig().get('telemetry.logger.level')).toBe(REMOTE_LOG_LEVEL);
  });

  it('should resolve the config server url with a single /api segment.', async () => {
    await initConfig();

    expect(requestedPaths).toStrictEqual([`${API_PREFIX}/capabilities`, `${API_PREFIX}/config/${CONFIG_NAME}/latest`]);
  });

  it('should fail with an actionable message when the document is not registered on the config server.', async () => {
    documentRegistered = false;

    await expect(initConfig()).rejects.toThrow(
      new RegExp(
        `failed to initialize configuration from the config server at "${baseUrl}".+` +
          `Config with given name and version was not found.+status=404.+config ${CONFIG_NAME} not found`,
        'su'
      )
    );
  });

  it.each(['true', 'false'])('should stay online regardless of BASEMAP_FALLBACK_MODE=%s.', async (fallbackMode) => {
    process.env.BASEMAP_FALLBACK_MODE = fallbackMode;

    await initConfig();

    expect(getConfig().get('telemetry.logger.level')).toBe(REMOTE_LOG_LEVEL);
    expect(requestedPaths).toContain(`${API_PREFIX}/config/${CONFIG_NAME}/latest`);
    expect(process.env.BASEMAP_FALLBACK_MODE).toBe(fallbackMode);
  });
});
