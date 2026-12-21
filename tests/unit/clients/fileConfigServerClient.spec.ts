import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { jsLogger } from '@map-colonies/js-logger';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { FileConfigServerClient } from '@src/clients/configServer/fileConfigServerClient';

describe('FileConfigServerClient', () => {
  let tempDir: string;
  let storagePath: string;

  const isRoot = process.getuid?.() === 0; // root (and some CI runners) ignore directory permission bits

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(tmpdir(), 'bmm-file-config-server-'));
    storagePath = path.join(tempDir, 'basemaps.json');
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  async function newClient(seed: readonly unknown[] = []): Promise<FileConfigServerClient> {
    return new FileConfigServerClient(storagePath, seed, await jsLogger({ enabled: false }));
  }

  describe('initialization', () => {
    it('should initialize the storage file from the seed when none exists yet', async () => {
      const seed = [{ id: 'basemap-1' }];
      const client = await newClient(seed);

      expect(existsSync(storagePath)).toBe(true);
      await expect(client.getLatest()).resolves.toEqual({ document: { basemaps: seed }, version: 1 });

      const onDisk = JSON.parse(readFileSync(storagePath, 'utf8')) as unknown;

      expect(onDisk).toEqual({ version: 1, basemaps: seed });
    });

    it('should initialize an empty collection as valid persisted data when the seed is empty', async () => {
      const client = await newClient([]);

      await expect(client.getLatest()).resolves.toEqual({ document: { basemaps: [] }, version: 1 });
    });

    it('should load an existing persisted file instead of reseeding from the seed value', async () => {
      await newClient([{ id: 'from-seed' }]);

      const client = await newClient([{ id: 'ignored-because-file-already-exists' }]);

      await expect(client.getLatest()).resolves.toEqual({ document: { basemaps: [{ id: 'from-seed' }] }, version: 1 });
    });

    it('should not mutate the on-disk file just by loading it', async () => {
      await newClient([{ id: 'from-seed' }]);
      const before = readFileSync(storagePath, 'utf8');

      await newClient([]);

      expect(readFileSync(storagePath, 'utf8')).toBe(before);
    });

    it('should fail with a clear error when the persisted file is not valid JSON', async () => {
      writeFileSync(storagePath, '{ not valid json');

      await expect(newClient([])).rejects.toThrow(/is corrupted \(invalid JSON\)/);
    });

    it('should fail with a clear error when the persisted file has the wrong shape', async () => {
      writeFileSync(storagePath, JSON.stringify({ basemaps: 'not-an-array' }));

      await expect(newClient([])).rejects.toThrow(/is corrupted/);

      writeFileSync(storagePath, JSON.stringify([{ id: 'a-bare-array-is-not-the-expected-shape' }]));

      await expect(newClient([])).rejects.toThrow(/is corrupted/);
    });

    it('should fail with a clear error when the storage directory does not exist', async () => {
      storagePath = path.join(tempDir, 'missing-subdir', 'basemaps.json');

      await expect(newClient([])).rejects.toThrow(/does not exist/);
    });

    it.skipIf(isRoot)('should fail with a clear error when the storage directory is not writable', async () => {
      chmodSync(tempDir, 0o500);
      try {
        await expect(newClient([])).rejects.toThrow(/is not writable/);
      } finally {
        chmodSync(tempDir, 0o700);
      }
    });
  });

  describe('getLatest', () => {
    it('should return independent clones, not references to the internal state', async () => {
      const client = await newClient([{ id: 'a' }]);

      const first = await client.getLatest();
      first.document.basemaps.push({ id: 'mutated' });

      expect((await client.getLatest()).document.basemaps).toEqual([{ id: 'a' }]);
    });
  });

  describe('save', () => {
    it('should persist the new document atomically and increment the version', async () => {
      const client = await newClient([]);

      const result = await client.save({ basemaps: [{ id: 'new' }] }, 1);

      expect(result).toEqual({ version: 2 });
      await expect(client.getLatest()).resolves.toEqual({ document: { basemaps: [{ id: 'new' }] }, version: 2 });

      const onDisk = JSON.parse(readFileSync(storagePath, 'utf8')) as unknown;

      expect(onDisk).toEqual({ version: 2, basemaps: [{ id: 'new' }] });
    });

    it('should reject a stale base version without changing the persisted state', async () => {
      const client = await newClient([{ id: 'a' }]);
      const before = readFileSync(storagePath, 'utf8');

      await expect(client.save({ basemaps: [{ id: 'b' }] }, 999)).rejects.toThrow(/stale write/);

      await expect(client.getLatest()).resolves.toEqual({ document: { basemaps: [{ id: 'a' }] }, version: 1 });
      expect(readFileSync(storagePath, 'utf8')).toBe(before);
    });

    it.skipIf(isRoot)('should not leave a corrupted or partial file behind when a write fails', async () => {
      const client = await newClient([{ id: 'a' }]);
      const before = readFileSync(storagePath, 'utf8');

      // Make the directory read-only so the atomic rename of the write fails; the original file must survive untouched.
      chmodSync(tempDir, 0o500);
      try {
        await expect(client.save({ basemaps: [{ id: 'b' }] }, 1)).rejects.toThrow(/failed to persist/);
      } finally {
        chmodSync(tempDir, 0o700);
      }

      expect(readFileSync(storagePath, 'utf8')).toBe(before);
      await expect(client.getLatest()).resolves.toEqual({ document: { basemaps: [{ id: 'a' }] }, version: 1 });
    });

    it('should serialize sequential writes correctly (version keeps incrementing by exactly one)', async () => {
      const client = await newClient([]);

      let version: number | undefined = (await client.getLatest()).version;
      for (let i = 0; i < 5; i += 1) {
        ({ version } = await client.save({ basemaps: [{ id: `entry-${i}` }] }, version));
      }

      expect(version).toBe(6);
      expect((await client.getLatest()).document.basemaps).toEqual([{ id: 'entry-4' }]);
    });
  });
});
