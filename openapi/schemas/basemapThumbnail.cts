/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/naming-convention */
import type * as AppShared from '@map-colonies/app-shared';
import type * as Zod from 'zod';
import type { RegisterContext } from './types.cts';

const shared = require('@map-colonies/app-shared') as typeof AppShared;

/** Leaf: a registered copy of the persisted thumbnail reference schema, unchanged. */
function registerBasemapThumbnail(ctx: RegisterContext): Zod.ZodTypeAny {
  return ctx.register(
    'basemapThumbnail',
    shared.BasemapThumbnailSchema,
    'A persisted thumbnail reference. The binary image itself lives in data-service (uploaded via catalog-web-app-bff); only its URL is part of the Basemap configuration.'
  );
}

const basemapThumbnailModule = { registerBasemapThumbnail };
module.exports = basemapThumbnailModule;
export type BasemapThumbnailModule = typeof basemapThumbnailModule;
