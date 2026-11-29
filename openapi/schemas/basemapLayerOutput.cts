/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/naming-convention */
import type * as AppShared from '@map-colonies/app-shared';
import type * as WmtsClient from '@map-colonies/wmts-client';
import type * as Zod from 'zod';
import type * as CatalogTypes from '../../src/basemaps/models/catalogTypes';
import type { RegisterContext } from './types.cts';
import type { ExtendExistingModule } from './extendExisting.cts';

const shared = require('@map-colonies/app-shared') as typeof AppShared;
const { CapabilityWMTSSchema } = require('@map-colonies/wmts-client') as typeof WmtsClient;
const { LayerRasterRecordSchema } = require('../../src/basemaps/models/catalogTypes.ts') as typeof CatalogTypes;
const { extendExisting } = require('./extendExisting.cts') as ExtendExistingModule;

interface BasemapLayerOutput {
  /** The registered component. */
  layerOutput: Zod.AnyZodObject;
  /** The app-shared factory's own output, used as the reference side for `importReview`'s equivalence check too. */
  layerOutputReference: Zod.ZodTypeAny;
}

/**
 * app-shared doesn't export the factory's own base object shape (id/order/opacity/
 * shouldBeUsedInModelDraping/source), so this is the minimal shape `extendExisting` needs to know those
 * are the only keys `source` may be swapped in for - a looser cast (e.g. straight to `Zod.AnyZodObject`)
 * would give `extendExisting` an `any` shape to check against, defeating it entirely.
 *
 * A `type`, not an `interface`: used as `Zod.ZodObject<BasemapLayerBaseShape>` below, which needs this to
 * structurally satisfy `ZodRawShape` (an index signature) - only a plain object type literal gets that
 * implicit index signature, an interface does not.
 */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
type BasemapLayerBaseShape = {
  id: Zod.ZodTypeAny;
  order: Zod.ZodTypeAny;
  opacity: Zod.ZodTypeAny;
  shouldBeUsedInModelDraping: Zod.ZodTypeAny;
  source: Zod.ZodTypeAny;
};

/** Joint: the app-shared factory's object wrapper (id/order/opacity/shouldBeUsedInModelDraping) with `source` replaced by the registered output-source union. */
function registerBasemapLayerOutput(ctx: RegisterContext, sourceOutput: Zod.ZodTypeAny, capability: Zod.ZodTypeAny): BasemapLayerOutput {
  const layerOutputReference = shared.createBasemapLayerOutputSchema(LayerRasterRecordSchema, CapabilityWMTSSchema);
  const layerOutput = ctx.registerJoint(
    'basemapLayerOutput',
    // the factory's own generic args only shape its (discarded) `source` field, so what's passed here
    // doesn't matter for the rest of the object - reusing `layerRasterRecord`/`capability` is just the
    // path of least resistance; `as unknown as Zod.ZodObject<BasemapLayerBaseShape>` undoes the factory's
    // own opaque return type (`z.ZodType<...>`, erased so its *consumers* only see `BasemapLayerOutput`),
    // the same way the factory itself casts its union back in app-shared.
    extendExisting(shared.createBasemapLayerOutputSchema(LayerRasterRecordSchema, capability) as unknown as Zod.ZodObject<BasemapLayerBaseShape>, {
      source: sourceOutput,
    }),
    layerOutputReference,
    'A Basemap layer as returned by reads, write responses and the import review. A catalog source is RESOLVED only when both the catalog record and its map server capability were found (layer and capabilities are then set); otherwise it is UNRESOLVED and layer and capabilities are null. External sources are always RESOLVED.'
  );
  return { layerOutput, layerOutputReference };
}

const basemapLayerOutputModule = { registerBasemapLayerOutput };
module.exports = basemapLayerOutputModule;
export type BasemapLayerOutputModule = typeof basemapLayerOutputModule;
