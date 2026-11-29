/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/naming-convention */
import type * as AppShared from '@map-colonies/app-shared';
import type * as WmtsClient from '@map-colonies/wmts-client';
import type * as Zod from 'zod';
import type * as CatalogTypes from '../../src/basemaps/models/catalogTypes';
import type { RegisterContext } from './types.cts';

const { z } = require('zod') as typeof Zod;
const shared = require('@map-colonies/app-shared') as typeof AppShared;
const { CapabilityWMTSSchema } = require('@map-colonies/wmts-client') as typeof WmtsClient;
const { LayerRasterRecordSchema } = require('../../src/basemaps/models/catalogTypes.ts') as typeof CatalogTypes;

/**
 * Named, individually $ref-able branches instead of app-shared's `createBasemapLayerSourceOutputSchema`
 * factory's inline 3-branch union, so each - and the capability/layer-record pieces they carry - is
 * independently documented and checked. `layer`/`capabilities` reuse the registered
 * `layerRasterRecord`/`capability` components directly rather than re-deriving
 * `RasterUniquenessSchema.merge(layerSchema)` by hand: for this service's one instantiation
 * (`LayerRasterRecordSchema = RasterUniquenessSchema.passthrough()`) that merge already reduces to
 * `layerRasterRecord`'s own shape, which `assertSchemasEquivalent` confirms by comparing against the
 * real merge on the reference side.
 *
 * Plain `.extend()`, not `extendExisting()`: `status`/`layer`/`capabilities` are genuinely new fields the
 * *output* entity adds on top of the *input* shapes it reuses (`catalogResourceLayerSourceShape`/
 * `externalLayerSourceShape` only have type/domain/uniqueness, or type/details) - `extendExisting` is for
 * overriding a key the base already declares, and would reject exactly the keys this joint needs to add.
 */
function registerBasemapLayerSourceOutput(
  ctx: RegisterContext,
  catalogResourceLayerSourceShape: Zod.AnyZodObject,
  externalLayerSourceShape: Zod.AnyZodObject,
  layerRasterRecord: Zod.ZodTypeAny,
  capability: Zod.ZodTypeAny
): Zod.ZodTypeAny {
  const resolvedStatus = z.literal(shared.ResourceResolutionStatus.RESOLVED);
  const unresolvedStatus = z.literal(shared.ResourceResolutionStatus.UNRESOLVED);

  const catalogResourceLayerSourceOutput = ctx.registerJoint(
    'catalogResourceLayerSourceOutput',
    catalogResourceLayerSourceShape.extend({ status: resolvedStatus, layer: layerRasterRecord, capabilities: capability }),
    shared.CatalogResourceLayerSourceSchema.extend({
      status: resolvedStatus,
      layer: shared.RasterUniquenessSchema.merge(LayerRasterRecordSchema),
      capabilities: CapabilityWMTSSchema,
    }),
    'A catalog resource as returned by reads, write responses and the import review. Keeps its original reference; present only when status is RESOLVED, meaning both the catalog record and its map server capability were found.'
  );
  const catalogResourceLayerSourceOutputUnresolved = ctx.registerJoint(
    'catalogResourceLayerSourceOutputUnresolved',
    catalogResourceLayerSourceShape.extend({ status: unresolvedStatus, layer: z.null(), capabilities: z.null() }),
    shared.CatalogResourceLayerSourceSchema.extend({ status: unresolvedStatus, layer: z.null(), capabilities: z.null() }),
    'A catalog resource reference that could not be resolved against this environment (the catalog record, its map server capability, or both, were not found); layer and capabilities are null until the dangling reference is fixed.'
  );
  const externalLayerSourceOutput = ctx.registerJoint(
    'externalLayerSourceOutput',
    externalLayerSourceShape.extend({ status: resolvedStatus }),
    shared.ExternalLayerSourceSchema.extend({ status: resolvedStatus }),
    'An externally-served layer as returned by reads. External layers need no resolution, so status is always RESOLVED.'
  );
  return ctx.registerJoint(
    'basemapLayerSourceOutput',
    z.union([catalogResourceLayerSourceOutput, catalogResourceLayerSourceOutputUnresolved, externalLayerSourceOutput]),
    shared.createBasemapLayerSourceOutputSchema(LayerRasterRecordSchema, CapabilityWMTSSchema),
    "A Basemap layer's source, as returned by reads, write responses and the import review."
  );
}

const basemapLayerSourceOutputModule = { registerBasemapLayerSourceOutput };
module.exports = basemapLayerSourceOutputModule;
export type BasemapLayerSourceOutputModule = typeof basemapLayerSourceOutputModule;
