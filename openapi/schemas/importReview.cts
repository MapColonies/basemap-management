/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/naming-convention */
import type * as Zod from 'zod';
import type * as ImportReviewSchemas from '../../src/basemaps/models/importReview.schema';
import type { RegisterContext } from './types.cts';

const { z } = require('zod') as typeof Zod;
const { ImportReviewBaseSchema } = require('../../src/basemaps/models/importReview.schema.ts') as typeof ImportReviewSchemas;

/**
 * Joint: the service-owned import-review draft model, with `layers` added (`ImportReviewBaseSchema` has
 * no `layers` field of its own - basemap-management's own review model adds it). `layers` is a documented
 * `$ref` to `basemapLayerOutput` rather than a separately-named component: it adds no fields and no
 * validation of its own, so there is nothing for a second named component to protect.
 *
 * Plain `.extend()`, not `extendExisting()`: `layers` is a genuinely new field, not an override of an
 * existing one.
 *
 * No description argument: `.extend()` preserves `ImportReviewBaseSchema`'s own description (set in
 * `importReview.schema.ts`) unchanged. `layers`' description stays here, though - it's basemap-management's
 * own addition to the model (`ImportReviewBaseSchema` has no `layers` field to attach it to).
 */
function registerImportReview(
  ctx: RegisterContext,
  thumbnail: Zod.ZodTypeAny,
  layerOutput: Zod.ZodTypeAny,
  layerOutputReference: Zod.ZodTypeAny
): Zod.ZodTypeAny {
  const importReviewReference = ImportReviewBaseSchema.extend({ layers: z.array(layerOutputReference) });

  return ctx.registerJoint(
    'importReview',
    ImportReviewBaseSchema.extend({
      thumbnail: thumbnail.nullable(),
      layers: z.array(
        layerOutput.describe(
          'One layer of an imported package, resolved against this environment exactly like a GET. A catalog source with status UNRESOLVED carries the dangling reference the user must resolve/replace or remove before saving.'
        )
      ),
    }),
    importReviewReference
  );
}

const importReviewModule = { registerImportReview };
module.exports = importReviewModule;
export type ImportReviewModule = typeof importReviewModule;
