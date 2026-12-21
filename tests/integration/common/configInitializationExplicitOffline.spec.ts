import { describe, beforeAll, afterAll, it, expect } from 'vitest';
import type * as configModule from '@src/common/config';

const UNREACHABLE_CONFIG_SERVER_URL = 'http://127.0.0.1:1/api';

let initConfig: typeof configModule.initConfig;
let getConfig: typeof configModule.getConfig;

describe('explicit offline configuration initialization', () => {
  beforeAll(async () => {
    process.env.CONFIG_OFFLINE_MODE = 'true';
    process.env.CONFIG_SERVER_URL = UNREACHABLE_CONFIG_SERVER_URL;
    ({ initConfig, getConfig } = await import('../../../src/common/config.ts'));
  });

  afterAll(() => {
    delete process.env.CONFIG_OFFLINE_MODE;
    delete process.env.CONFIG_SERVER_URL;
  });

  it('should initialize from the local config files when CONFIG_OFFLINE_MODE is explicitly "true".', async () => {
    await expect(initConfig()).resolves.toBeUndefined();

    expect(() => getConfig()).not.toThrow();
  });
});
