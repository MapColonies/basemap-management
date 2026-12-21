import { mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { jsLogger } from '@map-colonies/js-logger';
import { trace } from '@opentelemetry/api';
import request from 'supertest';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Application } from 'express';
import { getApp } from '@src/app';
import { SERVICES } from '@common/constants';
import { initConfig } from '@common/config';
import type { IBasemapManagementEnv } from '@common/env';
import type { PersistedBasemap } from '@src/basemaps/models/types';
import { CONFIG_SERVER_CLIENT, type IConfigServerClient } from '@src/clients/configServer/configServerClient';
import { FileConfigServerClient } from '@src/clients/configServer/fileConfigServerClient';
import { HttpConfigServerClient } from '@src/clients/configServer/httpConfigServerClient';

const CONFIG_SERVER_ENV = {
  configServer: { url: 'http://config-server/api', configName: 'basemaps', schemaId: 'https://mapcolonies.com/common/basemaps/v1' },
} as IBasemapManagementEnv;

function basemap(id: string, roles = { isCurrent: false, isForPreview: false }): PersistedBasemap {
  return { id, name: id, thumbnail: { url: 'https://example.com/thumb.png' }, layers: [], ...roles };
}

describe.each(['config-server', 'file'] as const)('DELETE persistence: %s', (mode) => {
  let tempDir: string;
  let storagePath: string;
  let stored: { version: number; basemaps: unknown[] };
  let rejectWrites: boolean;
  let writes: number;

  beforeAll(async () => {
    await initConfig();
  });

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(tmpdir(), 'bmm-delete-'));
    storagePath = path.join(tempDir, 'basemaps.json');
    stored = { version: 7, basemaps: [] };
    rejectWrites = false;
    writes = 0;
    vi.stubGlobal(
      'fetch',
      // eslint-disable-next-line @typescript-eslint/require-await
      vi.fn<typeof fetch>(async (_url, init) => {
        if (init?.method === 'POST') {
          writes += 1;
          if (rejectWrites) {
            return new Response(null, { status: 503 });
          }
          const body = JSON.parse(init.body as string) as { version: number; config: { basemaps: unknown[] } };
          if (body.version !== stored.version) {
            return new Response(null, { status: 409 });
          }
          stored = { version: stored.version + 1, basemaps: body.config.basemaps };
          return new Response(null, { status: 200 });
        }
        return new Response(
          JSON.stringify({ configs: [{ configName: 'basemaps', config: { basemaps: stored.basemaps }, version: stored.version }] })
        );
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    rmSync(tempDir, { recursive: true, force: true });
    rmSync(`${tempDir}-unavailable`, { recursive: true, force: true });
  });

  async function start(seed: PersistedBasemap[]): Promise<{ app: Application; client: IConfigServerClient }> {
    const logger = await jsLogger({ enabled: false });
    const client = mode === 'file' ? new FileConfigServerClient(storagePath, seed, logger) : new HttpConfigServerClient(CONFIG_SERVER_ENV, logger);
    const [app] = await getApp({
      override: [
        { token: SERVICES.LOGGER, provider: { useValue: logger } },
        { token: SERVICES.TRACER, provider: { useValue: trace.getTracer('delete-test') } },
        { token: CONFIG_SERVER_CLIENT, provider: { useValue: client } },
      ],
      useChild: true,
    });
    return { app, client };
  }

  function persisted(): unknown {
    return mode === 'file' ? (JSON.parse(readFileSync(storagePath, 'utf8')) as unknown) : stored;
  }

  it.each([
    { isCurrent: false, isForPreview: false },
    { isCurrent: false, isForPreview: true },
  ])('should persist deletion without modifying survivors or assigning roles, including after restart: %j', async (roles) => {
    const target = basemap('target', roles);
    const survivor = basemap('survivor', { isCurrent: !roles.isCurrent, isForPreview: !roles.isForPreview });
    const seed = [target, survivor];
    stored.basemaps = structuredClone(seed);
    const { app, client } = await start(seed);
    const { version } = await client.getLatest();

    const response = await request(app).delete('/basemaps/target');

    expect(response.status).toBe(204);
    expect(response).toSatisfyApiSpec();
    expect(persisted()).toEqual({ version: version! + 1, basemaps: [survivor] });
    expect((await request(app).get('/basemaps/target')).status).toBe(404);
    expect((await request(app).get('/basemaps')).body).toEqual([survivor]);

    const restarted = await start(seed);

    expect((await request(restarted.app).get('/basemaps')).body).toEqual([survivor]);
    expect((await request(restarted.app).get('/basemaps/target')).status).toBe(404);
  });

  it.each([
    { isCurrent: true, isForPreview: false },
    { isCurrent: true, isForPreview: true },
  ])('should refuse to delete the current default basemap, leaving persistence untouched: %j', async (roles) => {
    const target = basemap('target', roles);
    const survivor = basemap('survivor', { isCurrent: false, isForPreview: !roles.isForPreview });
    const seed = [target, survivor];
    stored.basemaps = structuredClone(seed);
    const { app } = await start(seed);
    const before = persisted();
    const beforeWrites = writes;

    const response = await request(app).delete('/basemaps/target');

    expect(response.status).toBe(409);
    expect(response).toSatisfyApiSpec();
    expect(persisted()).toEqual(before);
    expect(writes).toBe(beforeWrites);
    expect((await request(app).get('/basemaps')).body).toEqual(seed);
  });

  it('should delete a basemap that was the default once another basemap has been made the default', async () => {
    const target = basemap('target', { isCurrent: true, isForPreview: false });
    const survivor = basemap('survivor');
    const seed = [target, survivor];
    stored.basemaps = structuredClone(seed);
    const { app } = await start(seed);

    expect((await request(app).delete('/basemaps/target')).status).toBe(409);

    const handover = await request(app)
      .put('/basemaps/survivor')
      .send({ name: 'survivor', thumbnail: survivor.thumbnail, isCurrent: true, isForPreview: false, layers: [] });

    expect(handover.status).toBe(200);

    const promotedId = (handover.body as { id: string }).id;

    expect((await request(app).delete('/basemaps/target')).status).toBe(204);
    expect((await request(app).get('/basemaps')).body).toEqual([{ ...survivor, id: promotedId, isCurrent: true }]);
  });

  it('should persist deletion of the last basemap as an empty collection, without reseeding after restart', async () => {
    const seed = [basemap('last', { isCurrent: false, isForPreview: true })];
    stored.basemaps = structuredClone(seed);
    const { app } = await start(seed);

    expect((await request(app).delete('/basemaps/last')).status).toBe(204);

    const restarted = await start(seed);

    expect((await request(restarted.app).get('/basemaps')).body).toEqual([]);

    const before = persisted();
    const beforeWrites = writes;

    expect((await request(restarted.app).delete('/basemaps/last')).status).toBe(404);
    expect(persisted()).toEqual(before);
    expect(writes).toBe(beforeWrites);
  });

  it('should return an error without changing persisted state on a write failure, then permit retry', async () => {
    const seed = [basemap('target', { isCurrent: false, isForPreview: true })];
    stored.basemaps = structuredClone(seed);
    const { app, client } = await start(seed);
    const before = persisted();
    rejectWrites = true;
    if (mode === 'file') {
      renameSync(tempDir, `${tempDir}-unavailable`);
    }

    try {
      expect((await request(app).delete('/basemaps/target')).status).toBe(502);
      expect((await client.getLatest()).document.basemaps).toEqual(seed);
    } finally {
      if (mode === 'file') {
        renameSync(`${tempDir}-unavailable`, tempDir);
      }
    }

    expect(persisted()).toEqual(before);

    rejectWrites = false;

    expect((await request(app).delete('/basemaps/target')).status).toBe(204);
    await expect((await start(seed)).client.getLatest()).resolves.toMatchObject({ document: { basemaps: [] } });
  });
});
