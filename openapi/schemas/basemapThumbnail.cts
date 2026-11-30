/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/naming-convention */
import type * as AppShared from '@map-colonies/app-shared';
import type * as Zod from 'zod';
import type { RegisterContext } from './types.cts';

const shared = require('@map-colonies/app-shared') as typeof AppShared;

/** Leaf: a registered copy of the persisted thumbnail reference schema, unchanged (its description lives on the schema itself in app-shared). */
function registerBasemapThumbnail(ctx: RegisterContext): Zod.ZodTypeAny {
  return ctx.register('basemapThumbnail', shared.BasemapThumbnailSchema);
}

const basemapThumbnailModule = { registerBasemapThumbnail };
module.exports = basemapThumbnailModule;
export type BasemapThumbnailModule = typeof basemapThumbnailModule;
