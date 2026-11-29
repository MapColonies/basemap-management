/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/naming-convention */
import type * as AppShared from '@map-colonies/app-shared';
import type * as Zod from 'zod';

const shared = require('@map-colonies/app-shared') as typeof AppShared;

interface RoleFlags {
  isCurrent: Zod.ZodTypeAny;
  isForPreview: Zod.ZodTypeAny;
}

/**
 * `isCurrent`/`isForPreview` documentation, shared between `basemapWriteInput` and `basemap` (the output
 * entity adds nothing to these two fields beyond the write shape, so both reuse the same description).
 * A plain function, not a registered component: `.describe()` only adds documentation, so there is
 * nothing here for `assertSchemasEquivalent` to check.
 */
function getRoleFlags(): RoleFlags {
  const writeShape = shared.BasemapWriteInputSchema.shape;
  return {
    isCurrent: writeShape.isCurrent.describe('At most one Basemap may have isCurrent=true. Default for the Cesium map viewer.'),
    isForPreview: writeShape.isForPreview.describe(
      'At most one Basemap may have isForPreview=true. Default for OpenLayers preview viewers. Independent of isCurrent.'
    ),
  };
}

const roleFlagsModule = { getRoleFlags };
module.exports = roleFlagsModule;
export type RoleFlagsModule = typeof roleFlagsModule;
export type { RoleFlags };
