import type { PersistedBasemap } from '@map-colonies/app-shared';
import defaultConfig from '../../config/default.json';

export const DEFAULT_BASE_MAPS = defaultConfig.baseMaps.basemaps as unknown as PersistedBasemap[];

export const DEFAULT_CATALOG_PRODUCT = { productId: 'AYOSH_SOUTH_Z19', productType: 'Orthophoto' } as const;
