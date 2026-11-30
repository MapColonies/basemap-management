/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/naming-convention */
import type * as AppShared from '@map-colonies/app-shared';
import type * as Zod from 'zod';
import type { RegisterContext } from './types.cts';
import type { DescribeWithAddendumModule } from './describeWithAddendum.cts';

const shared = require('@map-colonies/app-shared') as typeof AppShared;
const { describeWithAddendum } = require('./describeWithAddendum.cts') as DescribeWithAddendumModule;

/**
 * Leaf: a registered copy of the raster catalog product identity schema. Its own description (what
 * productId/productType mean, why both are optional) lives on `RasterUniquenessSchema` itself in
 * app-shared; only the one fact specific to *this* service's resolution behavior is added here.
 */
function registerRasterUniqueness(ctx: RegisterContext): Zod.ZodTypeAny {
  return ctx.register(
    'rasterUniqueness',
    describeWithAddendum(shared.RasterUniquenessSchema, 'If both are missing/empty/unknown, the layer is returned with status UNRESOLVED.')
  );
}

const rasterUniquenessModule = { registerRasterUniqueness };
module.exports = rasterUniquenessModule;
export type RasterUniquenessModule = typeof rasterUniquenessModule;
