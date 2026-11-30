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
 * Leaf: the open string `protocol` field, named so `externalLayerDetails` can `$ref` it. What the field
 * means and its supported values live on `ExternalLayerDetailsSchema.shape.protocol` in app-shared; only
 * the note on *why* the OpenAPI schema stays an open string (an OpenAPI-documentation choice, not a
 * validation fact) is added here.
 */
function registerProtocol(ctx: RegisterContext): Zod.ZodTypeAny {
  return ctx.register(
    'protocol',
    describeWithAddendum(
      shared.ExternalLayerDetailsSchema.shape.protocol,
      'Enforced by the service at request-validation time; the schema stays an open string here so the list can grow in `@map-colonies/types` without a spec change.'
    )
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
 *
 * No description argument: `.extend()` preserves the base's own description, so this inherits
 * `ExternalLayerDetailsSchema`'s app-shared description unchanged - there is no wire-specific nuance to add.
 */
function registerExternalLayerDetails(ctx: RegisterContext, protocol: Zod.ZodTypeAny): Zod.ZodTypeAny {
  return ctx.registerJoint(
    'externalLayerDetails',
    extendExisting(shared.ExternalLayerDetailsSchema, {
      protocol,
      extras: shared.ExternalLayerDetailsSchema.shape.extras.openapi({ additionalProperties: true }),
    }),
    shared.ExternalLayerDetailsSchema
  );
}

const externalLayerDetailsModule = { registerProtocol, registerExternalLayerDetails };
module.exports = externalLayerDetailsModule;
export type ExternalLayerDetailsModule = typeof externalLayerDetailsModule;
