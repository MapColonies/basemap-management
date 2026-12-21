import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Logger } from '@map-colonies/js-logger';
import { UpstreamServiceError } from '@common/errors';
import type { IConfigServerClient, IConfigServerDocumentWithVersion, IRawConfigServerDocument } from './configServerClient';

interface IPersistedFileState {
  version: number;
  basemaps: unknown[];
}

const JSON_INDENT_SPACES = 2;

function isPersistedFileState(value: unknown): value is IPersistedFileState {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { version?: unknown }).version === 'number' &&
    Array.isArray((value as { basemaps?: unknown }).basemaps)
  );
}

function assertDirectoryWritable(dir: string): void {
  if (!existsSync(dir)) {
    throw new Error(
      `basemap fallback storage directory "${dir}" does not exist - mount a writable, persistent volume there before enabling FALLBACK_MODE`
    );
  }
  const probe = join(dir, `.write-test-${randomUUID()}`);
  try {
    writeFileSync(probe, '');
    unlinkSync(probe);
  } catch (error) {
    throw new Error(`basemap fallback storage directory "${dir}" is not writable: ${String(error)}`, { cause: error });
  }
}

function readStateFromDisk(filePath: string): IPersistedFileState {
  let raw: string;
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch (error) {
    throw new Error(`failed to read basemap fallback storage file "${filePath}": ${String(error)}`, { cause: error });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`basemap fallback storage file "${filePath}" is corrupted (invalid JSON): ${String(error)}`, { cause: error });
  }

  if (!isPersistedFileState(parsed)) {
    throw new Error(`basemap fallback storage file "${filePath}" is corrupted (expected { version: number, basemaps: array })`);
  }
  return parsed;
}

function writeStateAtomically(filePath: string, state: IPersistedFileState): void {
  const tempPath = `${filePath}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tempPath, JSON.stringify(state, null, JSON_INDENT_SPACES));
    renameSync(tempPath, filePath);
  } catch (error) {
    try {
      unlinkSync(tempPath);
    } catch {
      // best effort cleanup: the original write already failed, so a leftover temp file must not mask that error
    }
    throw new UpstreamServiceError(`failed to persist basemap fallback storage file "${filePath}": ${String(error)}`);
  }
}

export class FileConfigServerClient implements IConfigServerClient {
  private state: IPersistedFileState;

  public constructor(
    private readonly filePath: string,
    seedBasemaps: readonly unknown[],
    private readonly logger: Logger
  ) {
    const dir = dirname(filePath);
    assertDirectoryWritable(dir);

    if (existsSync(filePath)) {
      this.state = readStateFromDisk(filePath);
      this.logger.info({
        msg: 'basemap fallback storage: loaded existing persisted file, fallback.basemaps is ignored',
        filePath,
        version: this.state.version,
        basemapCount: this.state.basemaps.length,
      });
    } else {
      this.state = { version: 1, basemaps: structuredClone([...seedBasemaps]) };
      writeStateAtomically(filePath, this.state);
      this.logger.info({
        msg: 'basemap fallback storage: no persisted file found, initialized from fallback.basemaps',
        filePath,
        basemapCount: this.state.basemaps.length,
      });
    }
  }

  public async getLatest(): Promise<IConfigServerDocumentWithVersion> {
    return Promise.resolve({ document: { basemaps: structuredClone(this.state.basemaps) }, version: this.state.version });
  }

  public async save(document: IRawConfigServerDocument, baseVersion: number | undefined): Promise<{ version: number }> {
    if (baseVersion !== this.state.version) {
      return Promise.reject(new UpstreamServiceError(`stale write: expected base version ${String(this.state.version)}, got ${String(baseVersion)}`));
    }
    const nextState: IPersistedFileState = { version: this.state.version + 1, basemaps: structuredClone(document.basemaps) };
    writeStateAtomically(this.filePath, nextState);
    this.state = nextState;
    return Promise.resolve({ version: nextState.version });
  }
}
