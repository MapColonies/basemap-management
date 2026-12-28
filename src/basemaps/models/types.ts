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
import type { LayerRasterRecord } from './catalogTypes.ts';

export {
  ResourceResolutionStatus as Status,
  BasemapSupportedImageryProtocolsType as ImageryProtocolType,
  BASEMAP_SUPPORTED_PROTOCOLS as PROTOCOLS,
} from '@map-colonies/app-shared';
export { RASTER_PRODUCT_TYPES } from '@map-colonies/mc-model-types';
export type {
  BasemapLayerInput,
  BasemapLayerSourceInput,
  BasemapWriteInput,
  CatalogResourceLayerSource,
  ExternalLayerSource,
  PersistedBasemap,
  RasterUniqueness,
};

export type BasemapLayerSourceOutput = SharedBasemapLayerSourceOutput<LayerRasterRecord, CapabilityWMTS>;
export type BasemapLayerOutput = SharedBasemapLayerOutput<LayerRasterRecord, CapabilityWMTS>;
export type Basemap = SharedBasemap<LayerRasterRecord, CapabilityWMTS>;

export type PortableBasemap = Omit<BasemapWriteInput, 'thumbnail'> & {
  thumbnail: { file: string };
};

export interface ImportPackageThumbnail {
  mimeType: string;
  buffer: Buffer;
}
