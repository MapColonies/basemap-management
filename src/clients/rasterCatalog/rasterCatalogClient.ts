import type { LayerRasterRecord } from '@src/basemaps/models/catalogTypes';
import type { RasterUniqueness } from '@src/basemaps/models/types';

export interface IRasterCatalogClient {
  resolveLayers: (uniqueness: RasterUniqueness[]) => Promise<PromiseSettledResult<LayerRasterRecord | null>[]>;
}

export const RASTER_CATALOG_CLIENT = Symbol('RasterCatalogClient');
