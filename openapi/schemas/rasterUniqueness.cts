/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/naming-convention */
import type * as AppShared from '@map-colonies/app-shared';
import type * as Zod from 'zod';
import type { RegisterContext } from './types.cts';

const shared = require('@map-colonies/app-shared') as typeof AppShared;

/** Leaf: a registered copy of the raster catalog product identity schema, unchanged. */
function registerRasterUniqueness(ctx: RegisterContext): Zod.ZodTypeAny {
  return ctx.register(
    'rasterUniqueness',
    shared.RasterUniquenessSchema,
    'Identifies a raster catalog product. This is also the persisted/portable identity - there is no environment-specific id. Both fields are optional: a missing, empty or unknown value is accepted and the layer is returned with status UNRESOLVED.'
  );
}

const rasterUniquenessModule = { registerRasterUniqueness };
module.exports = rasterUniquenessModule;
export type RasterUniquenessModule = typeof rasterUniquenessModule;
