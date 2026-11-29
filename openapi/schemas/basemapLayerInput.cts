/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/naming-convention */
import type * as AppShared from '@map-colonies/app-shared';
import type * as Zod from 'zod';
import type { RegisterContext } from './types.cts';
import type { ExtendExistingModule } from './extendExisting.cts';

const shared = require('@map-colonies/app-shared') as typeof AppShared;
const { extendExisting } = require('./extendExisting.cts') as ExtendExistingModule;

/** Joint: app-shared's `BasemapLayerInputSchema` with `source` replaced by the registered input-source union. */
function registerBasemapLayerInput(ctx: RegisterContext, sourceInput: Zod.ZodTypeAny): Zod.ZodTypeAny {
  return ctx.registerJoint(
    'basemapLayerInput',
    extendExisting(shared.BasemapLayerInputSchema, {
      // field documentation: `.describe()` returns a copy with the same checks (the guard verifies that)
      shouldBeUsedInModelDraping: shared.BasemapLayerInputSchema.shape.shouldBeUsedInModelDraping.describe(
        'Only meaningful for layer sources eligible for 3D model draping. Omitted entirely for ineligible sources - never sent as false/disabled.'
      ),
      source: sourceInput,
    }),
    shared.BasemapLayerInputSchema
  );
}

const basemapLayerInputModule = { registerBasemapLayerInput };
module.exports = basemapLayerInputModule;
export type BasemapLayerInputModule = typeof basemapLayerInputModule;
