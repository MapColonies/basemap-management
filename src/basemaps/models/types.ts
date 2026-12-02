import {
  type Basemap as SharedBasemap,
  type BasemapLayerInput,
  type BasemapLayerOutput as SharedBasemapLayerOutput,
  type BasemapLayerSourceInput,
  type BasemapLayerSourceOutput as SharedBasemapLayerSourceOutput,
  type BasemapWriteInput,
  type CatalogResourceLayerSource,
  type ExternalLayerSource,
  type PersistedBasemap,
  type RasterUniqueness,
} from '@map-colonies/app-shared';
import type { CapabilityWMTS } from '@map-colonies/wmts-client';
import { ProductType } from '@map-colonies/types';
import type { LayerRasterRecord } from './catalogTypes.ts';

export {
  ResourceResolutionStatus as Status,
  BasemapSupportedImageryProtocolsType as ImageryProtocolType,
  BASEMAP_SUPPORTED_PROTOCOLS as PROTOCOLS,
} from '@map-colonies/app-shared';
export type {
  BasemapLayerInput,
  BasemapLayerSourceInput,
  BasemapWriteInput,
  CatalogResourceLayerSource,
  ExternalLayerSource,
  PersistedBasemap,
  RasterUniqueness,
};

export const THUMBNAIL_DIMENSION_PIXELS = 128;

export const RASTER_PRODUCT_TYPES: readonly string[] = [
  ProductType.ORTHOPHOTO,
  ProductType.ORTHOPHOTO_HISTORY,
  ProductType.ORTHOPHOTO_BEST,
  ProductType.RASTER_MAP,
  ProductType.RASTER_MAP_BEST,
  ProductType.RASTER_AID,
  ProductType.RASTER_AID_BEST,
  ProductType.RASTER_VECTOR,
  ProductType.RASTER_VECTOR_BEST,
];

export type BasemapLayerSourceOutput = SharedBasemapLayerSourceOutput<LayerRasterRecord, CapabilityWMTS>;
export type BasemapLayerOutput = SharedBasemapLayerOutput<LayerRasterRecord, CapabilityWMTS>;
export type Basemap = SharedBasemap<LayerRasterRecord, CapabilityWMTS>;

export interface PortableBasemapThumbnail {
  file: string;
  width: number;
  height: number;
}

export interface PortableBasemap {
  name: string;
  isCurrent: boolean;
  isForPreview: boolean;
  thumbnail: PortableBasemapThumbnail;
  layers: BasemapLayerInput[];
}

export interface ImportPackageThumbnail {
  mimeType: 'image/png' | 'image/webp';
  buffer: Buffer;
  width: number;
  height: number;
}
