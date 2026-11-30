/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/naming-convention */
import type * as AppShared from '@map-colonies/app-shared';
import type * as Zod from 'zod';
import type { RegisterContext } from './types.cts';
import type { ExtendExistingModule } from './extendExisting.cts';
import type { DescribeWithAddendumModule } from './describeWithAddendum.cts';

const shared = require('@map-colonies/app-shared') as typeof AppShared;
const { extendExisting } = require('./extendExisting.cts') as ExtendExistingModule;
const { describeWithAddendum } = require('./describeWithAddendum.cts') as DescribeWithAddendumModule;

/**
 * Joint: app-shared's `BasemapLayerInputSchema` with `source` replaced by the registered input-source
 * union. `shouldBeUsedInModelDraping`'s own meaning lives on the field in app-shared; only the
 * wire-specific nuance (it's omitted rather than sent as `false`) is added here.
 */
function registerBasemapLayerInput(ctx: RegisterContext, sourceInput: Zod.ZodTypeAny): Zod.ZodTypeAny {
  return ctx.registerJoint(
    'basemapLayerInput',
    extendExisting(shared.BasemapLayerInputSchema, {
      shouldBeUsedInModelDraping: describeWithAddendum(
        shared.BasemapLayerInputSchema.shape.shouldBeUsedInModelDraping,
        'Omitted entirely for ineligible sources - never sent as false/disabled.'
      ),
      source: sourceInput,
    }),
    shared.BasemapLayerInputSchema
  );
}

const basemapLayerInputModule = { registerBasemapLayerInput };
module.exports = basemapLayerInputModule;
export type BasemapLayerInputModule = typeof basemapLayerInputModule;
