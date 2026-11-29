/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/naming-convention */
import type * as AppShared from '@map-colonies/app-shared';
import type * as Zod from 'zod';
import type { RegisterContext } from './types.cts';
import type { ExtendExistingModule } from './extendExisting.cts';

const shared = require('@map-colonies/app-shared') as typeof AppShared;
const { extendExisting } = require('./extendExisting.cts') as ExtendExistingModule;

/** Leaf: the open string `protocol` field, named so `externalLayerDetails` can `$ref` it. */
function registerProtocol(ctx: RegisterContext): Zod.ZodTypeAny {
  return ctx.register(
    'protocol',
    shared.ExternalLayerDetailsSchema.shape.protocol,
    'Serving protocol of an external layer. The supported values come from the shared imagery protocol list (`WMS`, `WMTS`, `XYZ`, `OSM`, `MAPBOX_STYLE`, `BING_MAPS`) and are enforced by the service at request-validation time; the schema stays an open string so the list can grow in `@map-colonies/types` without a spec change.'
  );
}

/**
 * Joint: app-shared's `ExternalLayerDetailsSchema` with `protocol` replaced by its registered copy, and
 * `extras` tagged with an explicit `additionalProperties: true`. `extras` is `z.object({}).passthrough()`
 * in app-shared: zod-to-openapi only emits `additionalProperties` for an explicit `.catchall()`, never
 * for `.passthrough()`, so left as-is it would document `extras` as a closed object (openapi-typescript
 * then generates `Record<string, never>`, which can't hold the real passthrough value). Tagged explicitly
 * here instead of changing app-shared's validator; `findFirstDifference`'s `additionalProperties`
 * default-to-`true` normalization is what lets this still pass `assertSchemasEquivalent`.
 */
function registerExternalLayerDetails(ctx: RegisterContext, protocol: Zod.ZodTypeAny): Zod.ZodTypeAny {
  return ctx.registerJoint(
    'externalLayerDetails',
    extendExisting(shared.ExternalLayerDetailsSchema, {
      protocol,
      extras: shared.ExternalLayerDetailsSchema.shape.extras.openapi({ additionalProperties: true }),
    }),
    shared.ExternalLayerDetailsSchema,
    'Configuration for an externally-served layer. `protocol`/`name`/`url` are the only fields this service interprets; additional provider-specific keys are accepted and stored as-is. `protocol` must be one of the shared imagery protocols (WMS, WMTS, XYZ, OSM, MAPBOX_STYLE, BING_MAPS); that list is enforced by the service at request-validation time.'
  );
}

const externalLayerDetailsModule = { registerProtocol, registerExternalLayerDetails };
module.exports = externalLayerDetailsModule;
export type ExternalLayerDetailsModule = typeof externalLayerDetailsModule;
