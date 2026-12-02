/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/naming-convention */
import type * as AppShared from '@map-colonies/app-shared';
import type * as Zod from 'zod';
import type { RASTER_PRODUCT_TYPES as RasterProductTypesConst } from '../../src/basemaps/models/types.ts';
import type { RegisterContext } from './types.cts';
import type { ExtendExistingModule } from './extendExisting.cts';
import type { DescribeWithAddendumModule } from './describeWithAddendum.cts';

const shared = require('@map-colonies/app-shared') as typeof AppShared;
const { extendExisting } = require('./extendExisting.cts') as ExtendExistingModule;
const { describeWithAddendum } = require('./describeWithAddendum.cts') as DescribeWithAddendumModule;
const { RASTER_PRODUCT_TYPES } = require('../../src/basemaps/models/types.ts') as { RASTER_PRODUCT_TYPES: typeof RasterProductTypesConst };

/**
 * Joint: app-shared's `RasterUniquenessSchema` with `productType` tagged with the service's own current
 * known-value list (`RASTER_PRODUCT_TYPES`), via `.openapi({ enum })`. `productType` stays the plain,
 * unconstrained `z.string()` it is in app-shared (and every other direct caller of that schema, e.g. the
 * standalone migration scripts, still accepts any string) - but *this service's own HTTP API* does
 * enforce it: `express-openapi-validator` validates every request against the generated openapi3.yaml,
 * so POST/PUT now rejects an empty or out-of-list `productType` with 400 before it ever reaches
 * resolution. `productId` carries no such list (a catalog product id isn't a closed set) - an empty or
 * unrecognized `productId` paired with a *valid* `productType` still reaches resolution and comes back
 * UNRESOLVED (see `catalogResourceResolver.ts`). `document.cts`'s equivalence guard knows to allow
 * exactly this one documented divergence from the (enum-less) app-shared reference (see
 * `DOCUMENTATION_ENUM_PATH_SUFFIXES`).
 *
 * Its own description (what productId/productType mean) lives on `RasterUniquenessSchema` itself in
 * app-shared; only the one fact specific to *this* service's resolution behavior is added here.
 */
function registerRasterUniqueness(ctx: RegisterContext): Zod.ZodTypeAny {
  const rasterUniquenessShape = extendExisting(shared.RasterUniquenessSchema, {
    productType: shared.RasterUniquenessSchema.shape.productType.openapi({ enum: [...RASTER_PRODUCT_TYPES] }),
  });
  return ctx.registerJoint(
    'rasterUniqueness',
    describeWithAddendum(
      rasterUniquenessShape,
      'An empty or unrecognized productId (with a valid productType) still resolves the layer as UNRESOLVED rather than failing the request.'
    ),
    shared.RasterUniquenessSchema
  );
}

const rasterUniquenessModule = { registerRasterUniqueness };
module.exports = rasterUniquenessModule;
export type RasterUniquenessModule = typeof rasterUniquenessModule;
