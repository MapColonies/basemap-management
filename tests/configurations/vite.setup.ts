import 'reflect-metadata';

process.setMaxListeners(0);

for (const name of ['CONFIG_OFFLINE_MODE', 'CONFIG_SERVER_URL', 'CONFIG_NAME', 'CONFIG_VERSION', 'CONFIG_IGNORE_SERVER_IS_OLDER_VERSION_ERROR']) {
  delete process.env[name];
}
