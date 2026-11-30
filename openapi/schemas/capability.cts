/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/naming-convention */
import type * as WmtsClient from '@map-colonies/wmts-client';
import type * as Zod from 'zod';
import type { RegisterContext } from './types.cts';

const { CapabilityWMTSSchema } = require('@map-colonies/wmts-client') as typeof WmtsClient;

/** Leaf: a registered copy of the MapProxy WMTS capability schema, unchanged. */
function registerCapability(ctx: RegisterContext): Zod.ZodTypeAny {
  return ctx.register('capability', CapabilityWMTSSchema, 'MapProxy WMTS capability of a catalog layer.');
}

const capabilityModule = { registerCapability };
module.exports = capabilityModule;
export type CapabilityModule = typeof capabilityModule;
