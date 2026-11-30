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
 *
 * Descriptions aren't re-authored here: each branch (and the whole union) already carries its own
 * description from app-shared's factory (`createBasemapLayerSourceOutputSchema`) - `.options`/`.description`
 * below just reads it back, the same way `basemapLayerOutput.cts` reuses the factory's own object wrapper
 * rather than rebuilding it. The factory's return type is opaque (`z.ZodType<...>`, erased so its
 * *consumers* only see `BasemapLayerSourceOutput`), so the cast is needed to reach `.options` at all.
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

  type SourceOutputUnion = Zod.ZodUnion<[Zod.ZodTypeAny, Zod.ZodTypeAny, Zod.ZodTypeAny]>;
  const sourceOutputReference = shared.createBasemapLayerSourceOutputSchema(LayerRasterRecordSchema, CapabilityWMTSSchema);
  const [resolvedCatalogReference, unresolvedCatalogReference, externalReference] = (sourceOutputReference as unknown as SourceOutputUnion).options;

  const catalogResourceLayerSourceOutput = ctx.registerJoint(
    'catalogResourceLayerSourceOutput',
    catalogResourceLayerSourceShape
      .extend({ status: resolvedStatus, layer: layerRasterRecord, capabilities: capability })
      .describe(resolvedCatalogReference.description ?? ''),
    shared.CatalogResourceLayerSourceSchema.extend({
      status: resolvedStatus,
      layer: shared.RasterUniquenessSchema.merge(LayerRasterRecordSchema),
      capabilities: CapabilityWMTSSchema,
    })
  );
  const catalogResourceLayerSourceOutputUnresolved = ctx.registerJoint(
    'catalogResourceLayerSourceOutputUnresolved',
    catalogResourceLayerSourceShape
      .extend({ status: unresolvedStatus, layer: z.null(), capabilities: z.null() })
      .describe(unresolvedCatalogReference.description ?? ''),
    shared.CatalogResourceLayerSourceSchema.extend({ status: unresolvedStatus, layer: z.null(), capabilities: z.null() })
  );
  const externalLayerSourceOutput = ctx.registerJoint(
    'externalLayerSourceOutput',
    externalLayerSourceShape.extend({ status: resolvedStatus }).describe(externalReference.description ?? ''),
    shared.ExternalLayerSourceSchema.extend({ status: resolvedStatus })
  );
  return ctx.registerJoint(
    'basemapLayerSourceOutput',
    z
      .union([catalogResourceLayerSourceOutput, catalogResourceLayerSourceOutputUnresolved, externalLayerSourceOutput])
      .describe(sourceOutputReference.description ?? ''),
    sourceOutputReference
  );
}

const basemapLayerSourceOutputModule = { registerBasemapLayerSourceOutput };
module.exports = basemapLayerSourceOutputModule;
export type BasemapLayerSourceOutputModule = typeof basemapLayerSourceOutputModule;
