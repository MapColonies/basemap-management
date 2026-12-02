import type { Domain } from '@map-colonies/types';
import type { LayerRasterRecord } from '@src/basemaps/models/catalogTypes';
import type { RasterUniqueness } from '@src/basemaps/models/types';

export interface IRasterCatalogClient {
  resolveLayer: (domain: Domain.RASTER, uniqueness: RasterUniqueness) => Promise<LayerRasterRecord | null>;
}

export const RASTER_CATALOG_CLIENT = Symbol('RasterCatalogClient');
