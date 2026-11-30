/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/naming-convention */
import type * as Zod from 'zod';
import type * as ImportReviewSchemas from '../../src/basemaps/models/importReview.schema';
import type { RegisterContext } from './types.cts';

const { z } = require('zod') as typeof Zod;
const { ImportReviewBaseSchema, ImportReviewRoleConflictSchema } =
  require('../../src/basemaps/models/importReview.schema.ts') as typeof ImportReviewSchemas;

/**
 * Joint: the service-owned import-review draft model, with its role-conflict fields replaced by their
 * registered copies and `layers` added (`ImportReviewBaseSchema` has no `layers` field of its own -
 * basemap-management's own review model adds it). `layers` is a documented `$ref` to `basemapLayerOutput`
 * rather than a separately-named component: it adds no fields and no validation of its own, so there is
 * nothing for a second named component to protect.
 *
 * Plain `.extend()`, not `extendExisting()`: `layers` is a genuinely new field, and `extendExisting` would
 * reject it alongside the two fields (`currentRoleConflict`/`previewRoleConflict`) that really are overrides.
 *
 * No description argument: `.extend()` preserves `ImportReviewBaseSchema`'s own description (set in
 * `importReview.schema.ts`) unchanged. `layers`' description stays here, though - it's basemap-management's
 * own addition to the model (`ImportReviewBaseSchema` has no `layers` field to attach it to).
 */
function registerImportReview(ctx: RegisterContext, layerOutput: Zod.ZodTypeAny, layerOutputReference: Zod.ZodTypeAny): Zod.ZodTypeAny {
  const roleConflict = ctx.register('importReviewRoleConflict', ImportReviewRoleConflictSchema);
  const importReviewShape = ImportReviewBaseSchema.shape;
  const importReviewReference = ImportReviewBaseSchema.extend({ layers: z.array(layerOutputReference) });

  return ctx.registerJoint(
    'importReview',
    ImportReviewBaseSchema.extend({
      currentRoleConflict: roleConflict.optional().describe(importReviewShape.currentRoleConflict.description ?? ''),
      previewRoleConflict: roleConflict.optional().describe(importReviewShape.previewRoleConflict.description ?? ''),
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
