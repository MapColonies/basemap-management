import type { components } from '@openapi';
import type { Basemap } from '../models/types';

/**
 * The OpenAPI schema documents `productType`/`protocol` with the service's own known-value list (an
 * `enum`, enforced on writes by the request validator - see `openapi/schemas/rasterUniqueness.cts`/
 * `externalLayerDetails.cts`), which narrows the generated response type for those two fields to that
 * same literal union. A resolved `Basemap`'s own type keeps them as plain `string` (a catalog record's
 * `productType` is a passthrough field, not type-narrowed by zod) - this cast re-asserts what the
 * request validator already checked for every value actually stored.
 */
export function toApiBasemap(basemap: Basemap): components['schemas']['basemap'] {
  return basemap as unknown as components['schemas']['basemap'];
}

export function toApiBasemaps(basemaps: Basemap[]): components['schemas']['basemap'][] {
  return basemaps.map(toApiBasemap);
}
