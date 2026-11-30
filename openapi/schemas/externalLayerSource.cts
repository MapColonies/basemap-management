/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/naming-convention */
import type * as AppShared from '@map-colonies/app-shared';
import type * as Zod from 'zod';
import type { RegisterContext } from './types.cts';
import type { ExtendExistingModule } from './extendExisting.cts';
import type { DescribeWithAddendumModule } from './describeWithAddendum.cts';

const shared = require('@map-colonies/app-shared') as typeof AppShared;
const { extendExisting } = require('./extendExisting.cts') as ExtendExistingModule;
const { describeWithAddendum } = require('./describeWithAddendum.cts') as DescribeWithAddendumModule;

interface ExternalLayerSource {
  /** The registered component. */
  externalSource: Zod.AnyZodObject;
  /**
   * The same composition, kept untagged so the output branch (`externalLayerSourceOutput`) can
   * `.extend()` it too without triggering zod-to-openapi's `allOf: [$ref, ...]` wrapping - see the same
   * note on `catalogResourceLayerSourceShape` in `catalogResourceLayerSource.cts`.
   */
  externalLayerSourceShape: Zod.AnyZodObject;
}

/**
 * Joint: app-shared's `ExternalLayerSourceSchema` with `details` replaced by its registered copy, via
 * `extendExisting` (`details` already exists on `ExternalLayerSourceSchema`, so a typo here fails to
 * compile rather than silently registering an extra field). The schema's own description lives in
 * app-shared; only the wire-specific "accepted by POST/PUT" nuance is added here.
 */
function registerExternalLayerSource(ctx: RegisterContext, details: Zod.ZodTypeAny): ExternalLayerSource {
  const externalLayerSourceShape = extendExisting(shared.ExternalLayerSourceSchema, { details });
  const externalSource = ctx.registerJoint(
    'externalLayerSource',
    describeWithAddendum(externalLayerSourceShape, 'Accepted by POST/PUT.'),
    shared.ExternalLayerSourceSchema
  );
  return { externalSource, externalLayerSourceShape };
}

const externalLayerSourceModule = { registerExternalLayerSource };
module.exports = externalLayerSourceModule;
export type ExternalLayerSourceModule = typeof externalLayerSourceModule;
