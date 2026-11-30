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
 * Leaf: the `RASTER`-only catalog domain literal, named so `catalogResourceLayerSource` can `$ref` it. Its
 * own description lives on the field in app-shared; registered as-is here, no addendum needed.
 */
function registerDomain(ctx: RegisterContext): Zod.ZodTypeAny {
  return ctx.register('domain', shared.CatalogResourceLayerSourceSchema.shape.domain);
}

interface CatalogResourceLayerSource {
  /** The registered component. */
  catalogSource: Zod.AnyZodObject;
  /**
   * The same composition, kept untagged so the output branches (`catalogResourceLayerSourceOutput`
   * etc.) can `.extend()` it too without triggering zod-to-openapi's `allOf: [$ref, ...]` wrapping,
   * which only `.extend()`ing an already-*registered* schema produces - `assertSchemasEquivalent`'s
   * `resolveSchema` only collapses a single-member allOf, so a second extend built on the tagged copy
   * would wrongly look like drift.
   */
  catalogResourceLayerSourceShape: Zod.AnyZodObject;
}

/**
 * Joint: app-shared's `CatalogResourceLayerSourceSchema` with `domain`/`uniqueness` replaced by their
 * registered copies, via `extendExisting` (both keys already exist on `CatalogResourceLayerSourceSchema`,
 * so a typo here fails to compile rather than silently registering an extra field). The schema's own
 * description lives in app-shared; only the wire-specific "accepted by POST/PUT" nuance is added here.
 */
function registerCatalogResourceLayerSource(ctx: RegisterContext, domain: Zod.ZodTypeAny, uniqueness: Zod.ZodTypeAny): CatalogResourceLayerSource {
  const catalogResourceLayerSourceShape = extendExisting(shared.CatalogResourceLayerSourceSchema, { domain, uniqueness });
  const catalogSource = ctx.registerJoint(
    'catalogResourceLayerSource',
    describeWithAddendum(catalogResourceLayerSourceShape, 'Accepted by POST/PUT.'),
    shared.CatalogResourceLayerSourceSchema
  );
  return { catalogSource, catalogResourceLayerSourceShape };
}

const catalogResourceLayerSourceModule = { registerDomain, registerCatalogResourceLayerSource };
module.exports = catalogResourceLayerSourceModule;
export type CatalogResourceLayerSourceModule = typeof catalogResourceLayerSourceModule;
