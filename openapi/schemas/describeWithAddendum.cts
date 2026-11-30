/* eslint-disable @typescript-eslint/naming-convention */
import type * as Zod from 'zod';

/**
 * Appends a wire/API-specific addendum to a schema's existing description, rather than replacing it -
 * `.describe()` itself always *replaces* whatever description is already there, so every joint that needs
 * to add a basemap-management-specific nuance on top of app-shared's (or a service model's) own field/
 * schema documentation goes through this, instead of re-authoring the base text by hand (which drifts
 * the moment the base text changes - see the `rasterUniqueness`/`protocol` overrides this replaced).
 */
function describeWithAddendum<T extends Zod.ZodTypeAny>(schema: T, addendum: string): T {
  const base = schema.description ?? '';
  return schema.describe(base.length > 0 ? `${base} ${addendum}` : addendum);
}

const describeWithAddendumModule = { describeWithAddendum };
module.exports = describeWithAddendumModule;
export type DescribeWithAddendumModule = typeof describeWithAddendumModule;
