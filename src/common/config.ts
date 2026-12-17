import { ConfigError, type ConfigInstance, config } from '@map-colonies/config';
import { commonBoilerplateV3, type commonBoilerplateV3Type } from '@map-colonies/schemas';

// Choose here the type of the config instance and import this type from the entire application
type ConfigType = ConfigInstance<commonBoilerplateV3Type>;

const CONFIG_SERVER_URL = 'CONFIG_SERVER_URL';
const CONFIG_MANAGEMENT_URL = 'CONFIG_MANAGEMENT_URL';
const CONFIG_OFFLINE_MODE = 'CONFIG_OFFLINE_MODE';
const CONFIG_MANAGER_API_PATH = '/api';
const ERROR_BODY_PREVIEW_LENGTH = 200;
const TRAILING_SLASHES = /\/+$/u;

let configInstance: ConfigType | undefined;

function readEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value === undefined || value === '' ? undefined : value;
}

/**
 * Resolves the URL `@map-colonies/config` fetches this service's own configuration from.
 * `CONFIG_SERVER_URL` wins when set, otherwise the URL is derived from `CONFIG_MANAGEMENT_URL` -
 * the single config manager URL the deployment and the VSCode launch configuration already provide.
 * Returning `undefined` instead of falling back to the package default (`http://localhost:8080`)
 * keeps the service from silently talking to whatever happens to listen on that local port.
 */
function resolveConfigServerUrl(): string | undefined {
  const explicitUrl = readEnv(CONFIG_SERVER_URL);
  if (explicitUrl !== undefined) {
    return explicitUrl;
  }

  const configManagerUrl = readEnv(CONFIG_MANAGEMENT_URL);
  if (configManagerUrl !== undefined) {
    return `${configManagerUrl.replace(TRAILING_SLASHES, '')}${CONFIG_MANAGER_API_PATH}`;
  }

  return undefined;
}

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

/**
 * Turns the low level failures of `@map-colonies/config` into an actionable message.
 * Without it an HTML response from a wrong address surfaces only as an undici
 * `SyntaxError: Unexpected token '<', "<!DOCTYPE "... is not valid JSON`, with no hint of which URL was requested.
 */
function describeInitError(error: unknown, configServerUrl: string | undefined): Error {
  const source = configServerUrl === undefined ? 'the local configuration files' : `the config server at "${configServerUrl}"`;

  if (error instanceof SyntaxError) {
    return new Error(
      `failed to initialize configuration - ${source} answered with a non-JSON body (${error.message}). ` +
        `verify that ${CONFIG_SERVER_URL} (or ${CONFIG_MANAGEMENT_URL}) points at the config manager API and that no other service is listening on that address`,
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
 * Initializes the configuration by fetching it from the server.
 * This should only be called from the instrumentation file.
 * @param offlineMode when true the configuration is read from the local config files only, without contacting the config server.
 * @returns A Promise that resolves when the configuration is successfully initialized.
 */
async function initConfig(offlineMode?: boolean): Promise<void> {
  const isOfflineMode = offlineMode ?? readEnv(CONFIG_OFFLINE_MODE)?.toLowerCase() === 'true';
  const configServerUrl = resolveConfigServerUrl();

  if (!isOfflineMode && configServerUrl === undefined) {
    throw new Error(
      `cannot initialize configuration - neither ${CONFIG_SERVER_URL} nor ${CONFIG_MANAGEMENT_URL} is set and ${CONFIG_OFFLINE_MODE} is not enabled. ` +
        `set the config manager URL, or set ${CONFIG_OFFLINE_MODE}=true to initialize the configuration from the local config files`
    );
  }

  try {
    configInstance = await config({
      schema: commonBoilerplateV3,
      offlineMode,
      ...(configServerUrl === undefined ? {} : { configServerUrl }),
    });
  } catch (error) {
    throw describeInitError(error, isOfflineMode ? undefined : configServerUrl);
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
