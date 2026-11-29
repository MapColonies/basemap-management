/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/naming-convention */
import type * as Zod from 'zod';
import type * as CatalogTypes from '../../src/basemaps/models/catalogTypes';
import type { RegisterContext } from './types.cts';

const { LayerRasterRecordSchema } = require('../../src/basemaps/models/catalogTypes.ts') as typeof CatalogTypes;

/** Leaf: a registered copy of the resolved catalog layer record schema, unchanged. */
function registerLayerRasterRecord(ctx: RegisterContext): Zod.ZodTypeAny {
  return ctx.register(
    'layerRasterRecord',
    LayerRasterRecordSchema,
    'The resolved catalog layer record (its product reference; all other record fields pass through).'
  );
}

const layerRasterRecordModule = { registerLayerRasterRecord };
module.exports = layerRasterRecordModule;
export type LayerRasterRecordModule = typeof layerRasterRecordModule;
