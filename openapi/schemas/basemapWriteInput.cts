/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/naming-convention */
import type * as AppShared from '@map-colonies/app-shared';
import type * as Zod from 'zod';
import type { RegisterContext } from './types.cts';
import type { RoleFlags } from './roleFlags.cts';
import type { ExtendExistingModule } from './extendExisting.cts';

const { z } = require('zod') as typeof Zod;
const shared = require('@map-colonies/app-shared') as typeof AppShared;
const { extendExisting } = require('./extendExisting.cts') as ExtendExistingModule;

/** Joint: app-shared's `BasemapWriteInputSchema` with `thumbnail`/`layers` replaced by their registered copies. */
function registerBasemapWriteInput(
  ctx: RegisterContext,
  roleFlags: RoleFlags,
  thumbnail: Zod.ZodTypeAny,
  layerInput: Zod.ZodTypeAny
): Zod.ZodTypeAny {
  return ctx.registerJoint(
    'basemapWriteInput',
    extendExisting(shared.BasemapWriteInputSchema, { ...roleFlags, thumbnail, layers: z.array(layerInput) }),
    shared.BasemapWriteInputSchema,
    'Same shape as a persisted Basemap, minus the server-assigned id. Catalog layer sources are references (no status, layer or capabilities).'
  );
}

const basemapWriteInputModule = { registerBasemapWriteInput };
module.exports = basemapWriteInputModule;
export type BasemapWriteInputModule = typeof basemapWriteInputModule;
