import { config, ConfigError, type ConfigInstance } from '@map-colonies/config';
import { commonBoilerplateV3, type commonBoilerplateV3Type } from '@map-colonies/schemas';

type ConfigType = ConfigInstance<commonBoilerplateV3Type>;

const CONFIG_SERVER_URL = 'CONFIG_SERVER_URL';
const CONFIG_OFFLINE_MODE = 'CONFIG_OFFLINE_MODE';
const ERROR_BODY_PREVIEW_LENGTH = 200;

let configInstance: ConfigType | undefined;

function describeConfigErrorPayload(payload: unknown): string {
  if (Array.isArray(payload)) {
    const messages = payload.map((item) => (item as { message?: unknown }).message).filter((message) => typeof message === 'string');
    return messages.length > 0 ? ` (${messages.join('; ')})` : '';
  }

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
        `verify that ${CONFIG_SERVER_URL} points at the config manager API and that no other service is listening on that address`,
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
