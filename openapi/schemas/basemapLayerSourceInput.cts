/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/naming-convention */
import type * as AppShared from '@map-colonies/app-shared';
import type * as Zod from 'zod';
import type { DiscriminatedUnionMatchingModule } from './discriminatedUnionMatching.cts';
import type { RegisterContext } from './types.cts';

const shared = require('@map-colonies/app-shared') as typeof AppShared;
const { discriminatedUnionMatching } = require('./discriminatedUnionMatching.cts') as DiscriminatedUnionMatchingModule;

/**
 * Joint: a discriminated union of the two registered input-source components. `discriminatedUnionMatching`
 * (not a plain `z.discriminatedUnion()`) ties the branch array's length to `BasemapLayerSourceInputSchema`'s
 * own, so a third branch slipped into the array literal here fails to compile instead of only being
 * caught by `assertSchemasEquivalent` at generation time.
 */
function registerBasemapLayerSourceInput(ctx: RegisterContext, catalogSource: Zod.AnyZodObject, externalSource: Zod.AnyZodObject): Zod.ZodTypeAny {
  return ctx.registerJoint(
    'basemapLayerSourceInput',
    discriminatedUnionMatching('type', shared.BasemapLayerSourceInputSchema, [catalogSource, externalSource]),
    shared.BasemapLayerSourceInputSchema,
    "A Basemap layer's source, as accepted by POST/PUT."
  );
}

const basemapLayerSourceInputModule = { registerBasemapLayerSourceInput };
module.exports = basemapLayerSourceInputModule;
export type BasemapLayerSourceInputModule = typeof basemapLayerSourceInputModule;
