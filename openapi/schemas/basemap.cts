/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/naming-convention */
import type * as AppShared from '@map-colonies/app-shared';
import type * as WmtsClient from '@map-colonies/wmts-client';
import type * as Zod from 'zod';
import type * as CatalogTypes from '../../src/basemaps/models/catalogTypes';
import type { RegisterContext } from './types.cts';
import type { ExtendExistingModule } from './extendExisting.cts';

const { z } = require('zod') as typeof Zod;
const shared = require('@map-colonies/app-shared') as typeof AppShared;
const { CapabilityWMTSSchema } = require('@map-colonies/wmts-client') as typeof WmtsClient;
const { LayerRasterRecordSchema } = require('../../src/basemaps/models/catalogTypes.ts') as typeof CatalogTypes;
const { extendExisting } = require('./extendExisting.cts') as ExtendExistingModule;

/**
 * Joint: app-shared's `PersistedBasemapSchema` with `thumbnail`/`layers` replaced by their registered
 * copies. `extendExisting` (rather than a plain `.extend()`) means a typo or an accidental new field here
 * fails to compile: only `PersistedBasemapSchema`'s own keys (`thumbnail`, `isCurrent`, `isForPreview`,
 * `layers`, plus whatever else it declares) may be overridden, nothing can be silently added.
 *
 * `isCurrent`/`isForPreview` are left untouched (their documentation lives on the fields in app-shared),
 * and no description argument is passed either - `.extend()` preserves `PersistedBasemapSchema`'s own
 * description unchanged.
 */
function registerBasemap(ctx: RegisterContext, thumbnail: Zod.ZodTypeAny, layerOutput: Zod.ZodTypeAny): Zod.ZodTypeAny {
  return ctx.registerJoint(
    'basemap',
    extendExisting(shared.PersistedBasemapSchema, { thumbnail, layers: z.array(layerOutput) }),
    shared.createBasemapSchema(LayerRasterRecordSchema, CapabilityWMTSSchema)
  );
}

const basemapModule = { registerBasemap };
module.exports = basemapModule;
export type BasemapModule = typeof basemapModule;
