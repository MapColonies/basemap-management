import * as http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { commonBoilerplateV3 } from '@map-colonies/schemas';

const API_PREFIX = '/api';
const ENV_KEYS = ['SERVER_PORT', 'CONFIG_OFFLINE_MODE', 'CONFIG_SERVER_URL', 'FALLBACK_MODE', 'FALLBACK_STORAGE_PATH', 'BASE_MAPS'] as const;

let configServer: http.Server;
let configServerUrl: string;
let tempDir: string;
let shutdownService: (() => Promise<void>) | undefined;
const originalEnv = new Map<string, string | undefined>();

type EnvEntries = [name: (typeof ENV_KEYS)[number], value: string][];

function createConfigServerFixture(): http.Server {
  return http.createServer((req, res) => {
    const { pathname } = new URL(req.url ?? '/', 'http://localhost');
    res.writeHead(pathname.startsWith(API_PREFIX) ? 200 : 404, { 'content-type': 'application/json' });
    if (pathname === `${API_PREFIX}/capabilities`) {
      res.end(JSON.stringify({ serverVersion: '2.0.0', schemasPackageVersion: '99.0.0', pubSubEnabled: false }));
    } else if (pathname.startsWith(`${API_PREFIX}/config/`)) {
      res.end(
        JSON.stringify({
          configName: 'basemap-management',
          schemaId: commonBoilerplateV3.$id,
          version: 1,
          config: {},
          createdAt: 0,
          createdBy: 'test',
        })
      );
    } else {
      res.end(JSON.stringify({ message: 'not found' }));
    }
  });
}

async function getFreePort(): Promise<number> {
  const probe = http.createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return port;
}

async function startService(env: EnvEntries): Promise<{ url: string; shutdown: () => Promise<void>; onSignalSpy: () => number }> {
  const port = await getFreePort();
  for (const key of ENV_KEYS) {
    delete process.env[key];
  }
  for (const [name, value] of [...env, ['SERVER_PORT', String(port)] as const]) {
    process.env[name] = value;
  }

  vi.resetModules();
  await import('../../../src/instrumentation.mts');
  const { getTracing } = await import('../../../src/common/tracing.ts');
  const stopTracing = vi.spyOn(getTracing(), 'stop');
  await import('../../../src/index.ts');

  const url = `http://127.0.0.1:${port}`;
  await vi.waitFor(async () => fetch(`${url}/liveness`), { timeout: 10_000, interval: 50 });

  let stopped = false;
  const killSpy = vi.spyOn(process, 'kill').mockImplementation(() => true);
  const shutdown = async (): Promise<void> => {
    if (stopped) {
      return;
    }
    stopped = true;
    process.emit('SIGTERM', 'SIGTERM');
    await vi.waitFor(() => expect(killSpy).toHaveBeenCalledWith(process.pid, 'SIGTERM'), { timeout: 10_000, interval: 50 });
    killSpy.mockRestore();
  };
  shutdownService = shutdown;
  return { url, shutdown, onSignalSpy: () => stopTracing.mock.calls.length };
}

describe('liveness endpoint (real index.ts / Terminus initialization)', { timeout: 30_000 }, () => {
  beforeAll(async () => {
    configServer = createConfigServerFixture();
    await new Promise<void>((resolve) => configServer.listen(0, '127.0.0.1', resolve));
    configServerUrl = `http://127.0.0.1:${(configServer.address() as AddressInfo).port}${API_PREFIX}`;
    tempDir = mkdtempSync(path.join(tmpdir(), 'bmm-liveness-'));
    for (const key of ENV_KEYS) {
      originalEnv.set(key, process.env[key]);
    }
  });

  beforeEach(() => {
    shutdownService = undefined;
  });

  afterEach(async () => {
    await shutdownService?.();
  });

  afterAll(async () => {
    for (const key of ENV_KEYS) {
      const original = originalEnv.get(key);
      if (original === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = original;
      }
    }
    rmSync(tempDir, { recursive: true, force: true });
    await new Promise<void>((resolve, reject) => configServer.close((error) => (error ? reject(error) : resolve())));
  });

  describe.each([
    ['unset', undefined],
    ['true', 'true'],
    ['false', 'false'],
  ])('CONFIG_OFFLINE_MODE=%s', (_label, offlineMode) => {
    it.each(['false', 'true'])('should answer 200 on /liveness with FALLBACK_MODE=%s once started.', async (fallbackMode) => {
      const env: EnvEntries = [['FALLBACK_MODE', fallbackMode]];
      if (offlineMode !== undefined) {
        env.push(['CONFIG_OFFLINE_MODE', offlineMode]);
      }
      if (offlineMode === 'false') {
        env.push(['CONFIG_SERVER_URL', configServerUrl]);
      }
      if (fallbackMode === 'true') {
        env.push(['FALLBACK_STORAGE_PATH', path.join(tempDir, `basemaps-${String(offlineMode)}.json`)], ['BASE_MAPS', '[]']);
      }
      const { url } = await startService(env);

      const response = await fetch(`${url}/liveness`);

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toStrictEqual({ status: 'ok' });
    });
  });

  it('should register graceful shutdown: on SIGTERM it runs the onSignal handler, stops listening and re-sends the signal.', async () => {
    const { url, shutdown, onSignalSpy } = await startService([]);

    expect((await fetch(`${url}/liveness`)).status).toBe(200);
    expect(onSignalSpy()).toBe(0);

    await shutdown();

    expect(onSignalSpy()).toBe(1);
    await expect(fetch(`${url}/liveness`)).rejects.toThrow();
  });
});
