/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/naming-convention */
import type * as AppShared from '@map-colonies/app-shared';
import type * as Zod from 'zod';
import type { RegisterContext } from './types.cts';

const { z } = require('zod') as typeof Zod;
const shared = require('@map-colonies/app-shared') as typeof AppShared;

/** Joint: a discriminated union of the two registered input-source components. */
function registerBasemapLayerSourceInput(ctx: RegisterContext, catalogSource: Zod.AnyZodObject, externalSource: Zod.AnyZodObject): Zod.ZodTypeAny {
  return ctx.registerJoint(
    'basemapLayerSourceInput',
    z.discriminatedUnion('type', [catalogSource, externalSource]),
    shared.BasemapLayerSourceInputSchema,
    "A Basemap layer's source, as accepted by POST/PUT."
  );
}

const basemapLayerSourceInputModule = { registerBasemapLayerSourceInput };
module.exports = basemapLayerSourceInputModule;
export type BasemapLayerSourceInputModule = typeof basemapLayerSourceInputModule;
