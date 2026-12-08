import { Domain, ProductType } from '@map-colonies/types';
import { SourceType, type PersistedBasemap } from '@map-colonies/app-shared';

const THUMBNAIL_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAIAAAACACAIAAABMXPacAAAAw0lEQVR42u3RMQEAAAzCMPyrQSIytiOV0KQ6LRYAACAAAAQAgAAAEAAAAgBAAAAIAAABACAAAAQAgAAAEAAAAgBAAAAIAAABACAAAAQAgAAAEAAAAgBAAAAIAAABACAAAAQAgAAAEAAAAgBAAAAIAAAAAgBAAAAIAAABACAAAAQAgAAAEAAAAgBAAAAIAAABACAAAAQAgAAAEAAAAgBAAAAIAAABACAAAAQAgAAAEAAAAgBAAAAIAAABACAAAAQAgAB8aFsnB72+Q3bTAAAAAElFTkSuQmCC';

const FIXTURE_CATALOG_PRODUCT = { productId: 'FIXTURE_PRODUCT_Z19', productType: ProductType.ORTHOPHOTO } as const;

const MISSING_CATALOG_PRODUCT = { productId: 'FIXTURE_MISSING_PRODUCT', productType: ProductType.ORTHOPHOTO } as const;

const catalogSource = (uniqueness: { productId: string; productType: string }): PersistedBasemap['layers'][number]['source'] => ({
  type: SourceType.CATALOG_RESOURCE,
  domain: Domain.RASTER,
  uniqueness,
});

const externalSource = (name: string): PersistedBasemap['layers'][number]['source'] => ({
  type: SourceType.EXTERNAL,
  details: { protocol: 'XYZ', name, url: 'https://tiles.fixture.test/{z}/{x}/{y}.png' },
});

const currentBasemap: PersistedBasemap = {
  id: 'fixture-basemap-01',
  name: 'Fixture Current',
  thumbnail: { url: THUMBNAIL_URL },
  isCurrent: true,
  isForPreview: false,
  layers: [
    { id: 'fixture-layer-01-01', order: 0, opacity: 1, source: externalSource('Fixture Street Tiles') },
    { id: 'fixture-layer-01-02', order: 1, opacity: 1, shouldBeUsedInModelDraping: true, source: catalogSource(FIXTURE_CATALOG_PRODUCT) },
    { id: 'fixture-layer-01-03', order: 2, opacity: 1, shouldBeUsedInModelDraping: true, source: catalogSource(MISSING_CATALOG_PRODUCT) },
  ],
};

const compositeBasemap: PersistedBasemap = {
  id: 'fixture-basemap-02',
  name: 'Fixture Raster Composite',
  thumbnail: { url: THUMBNAIL_URL },
  isCurrent: false,
  isForPreview: false,
  layers: [
    { id: 'fixture-layer-02-01', order: 0, opacity: 0.75, shouldBeUsedInModelDraping: true, source: catalogSource(FIXTURE_CATALOG_PRODUCT) },
    { id: 'fixture-layer-02-02', order: 1, opacity: 0.5, source: catalogSource(FIXTURE_CATALOG_PRODUCT) },
    { id: 'fixture-layer-02-03', order: 2, opacity: 0.9, source: externalSource('Fixture Overlay') },
    { id: 'fixture-layer-02-04', order: 3, opacity: 1, source: catalogSource(MISSING_CATALOG_PRODUCT) },
  ],
};

const minimalBasemap: PersistedBasemap = {
  id: 'fixture-basemap-03',
  name: 'Fixture Minimal',
  thumbnail: { url: THUMBNAIL_URL },
  isCurrent: false,
  isForPreview: false,
  layers: [{ id: 'fixture-layer-03-01', order: 0, opacity: 0.4, source: catalogSource(FIXTURE_CATALOG_PRODUCT) }],
};

const FALLBACK_BASEMAPS: PersistedBasemap[] = [currentBasemap, compositeBasemap, minimalBasemap];

const FIXTURE_UNRESOLVED_LAYER_IDS = ['fixture-layer-01-03', 'fixture-layer-02-04'];

export { FIXTURE_CATALOG_PRODUCT, FIXTURE_UNRESOLVED_LAYER_IDS, FALLBACK_BASEMAPS, currentBasemap, compositeBasemap, minimalBasemap };
