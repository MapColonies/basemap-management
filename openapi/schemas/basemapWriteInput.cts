/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/naming-convention */
import type * as AppShared from '@map-colonies/app-shared';
import type * as Zod from 'zod';
import type { RegisterContext } from './types.cts';
import type { ExtendExistingModule } from './extendExisting.cts';

const { z } = require('zod') as typeof Zod;
const shared = require('@map-colonies/app-shared') as typeof AppShared;
const { extendExisting } = require('./extendExisting.cts') as ExtendExistingModule;

/**
 * Joint: app-shared's `BasemapWriteInputSchema` with `thumbnail`/`layers` replaced by their registered
 * copies. `isCurrent`/`isForPreview` are left untouched - their documentation lives on the fields
 * themselves in app-shared now, so there is nothing to override. No description argument either:
 * `.extend()` preserves the base's own description unchanged, and there is no wire-specific nuance to add.
 */
function registerBasemapWriteInput(ctx: RegisterContext, thumbnail: Zod.ZodTypeAny, layerInput: Zod.ZodTypeAny): Zod.ZodTypeAny {
  return ctx.registerJoint(
    'basemapWriteInput',
    extendExisting(shared.BasemapWriteInputSchema, { thumbnail, layers: z.array(layerInput) }),
    shared.BasemapWriteInputSchema
  );
}

const basemapWriteInputModule = { registerBasemapWriteInput };
module.exports = basemapWriteInputModule;
export type BasemapWriteInputModule = typeof basemapWriteInputModule;
