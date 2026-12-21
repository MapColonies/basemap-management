import { ConfigError, type ConfigInstance, config } from '@map-colonies/config';
import { commonBoilerplateV3, type commonBoilerplateV3Type } from '@map-colonies/schemas';

// Choose here the type of the config instance and import this type from the entire application
type ConfigType = ConfigInstance<commonBoilerplateV3Type>;

const CONFIG_SERVER_URL = 'CONFIG_SERVER_URL';
const CONFIG_OFFLINE_MODE = 'CONFIG_OFFLINE_MODE';
const ERROR_BODY_PREVIEW_LENGTH = 200;

let configInstance: ConfigType | undefined;

function describeConfigErrorPayload(payload: unknown): string {
  if (typeof payload !== 'object' || payload === null) {
    return '';
  }

  const { statusCode, headers, body } = payload as { statusCode?: unknown; headers?: unknown; body?: unknown };
  const contentType = typeof headers === 'object' && headers !== null ? (headers as Record<string, unknown>)['content-type'] : undefined;

  const details = [
    typeof statusCode === 'number' ? `status=${statusCode}` : undefined,
    typeof contentType === 'string' ? `contentType=${contentType}` : undefined,
    typeof body === 'string' ? `body=${body.slice(0, ERROR_BODY_PREVIEW_LENGTH)}` : undefined,
  ].filter((detail): detail is string => detail !== undefined);

  return details.length > 0 ? ` (${details.join(', ')})` : '';
}

function describeInitError(error: unknown, configServerUrl: string | undefined): Error {
  const source = configServerUrl === undefined ? 'the local configuration files' : `the config server at "${configServerUrl}"`;

  if (error instanceof SyntaxError) {
    return new Error(
      `failed to initialize configuration - ${source} answered with a non-JSON body (${error.message}). ` +
        `verify that ${CONFIG_SERVER_URL} is the config manager API base including /api (e.g. http://config-server/api) and that no other service is listening on that address`,
      { cause: error }
    );
  }

  if (error instanceof ConfigError) {
    return new Error(
      `failed to initialize configuration from ${source} - ${error.name}: ${error.message}${describeConfigErrorPayload(error.payload)}`,
      {
        cause: error,
      }
    );
  }

  return new Error(`failed to initialize configuration from ${source} - ${String(error)}`, { cause: error });
}

/**
 * Initializes the configuration of the service itself.
 * This should only be called from the instrumentation file.
 *
 * Offline is the default (`offlineMode: true`), so the configuration is built from the local config files and the
 * environment and no document has to be registered in config-server for it. As in `ts-server-boilerplate`,
 * `@map-colonies/config` lets `CONFIG_OFFLINE_MODE` override the option and validates it. This is
 * unrelated to `BASEMAP_FALLBACK_MODE`, which alone decides where basemaps are persisted, and to the
 * config-server, raster catalog and map server clients, which keep calling their configured services.
 *
 * Remote initialization stays available by setting `CONFIG_OFFLINE_MODE=false` together with `CONFIG_SERVER_URL`.
 * @returns A Promise that resolves when the configuration is successfully initialized.
 */
async function initConfig(): Promise<void> {
  const offlineModeValue = process.env[CONFIG_OFFLINE_MODE];

  if (offlineModeValue === '') {
    throw new Error(
      `invalid ${CONFIG_OFFLINE_MODE} environment value "" - expected "true" or "false", or leave it unset to initialize from the local config files`
    );
  }

  const configServerUrl = offlineModeValue === 'false' ? (process.env[CONFIG_SERVER_URL]?.trim() ?? '') : undefined;
  if (configServerUrl === '') {
    throw new Error(
      `cannot initialize configuration - ${CONFIG_OFFLINE_MODE} is disabled but ${CONFIG_SERVER_URL} is not set. ` +
        `set the config server URL, or set ${CONFIG_OFFLINE_MODE}=true to initialize the configuration from the local config files`
    );
  }

  try {
    configInstance = await config({ schema: commonBoilerplateV3, offlineMode: true });
  } catch (error) {
    throw describeInitError(error, configServerUrl);
  }
}

function getConfig(): ConfigType {
  if (!configInstance) {
    throw new Error('config not initialized');
  }
  return configInstance;
}

export { getConfig, initConfig };
export type { ConfigType };
