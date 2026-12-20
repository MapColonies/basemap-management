/* eslint-disable */
// This file was auto-generated. Do not edit manually.
// To update, run the error generation script again.

import type { TypedRequestHandlers as ImportedTypedRequestHandlers } from '@map-colonies/openapi-express-types';
export type paths = {
  '/basemaps': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** List all Basemaps */
    get: operations['listBasemaps'];
    put?: never;
    /** Create a new Basemap. The thumbnail must be a ready URL - uploading the image itself is handled by catalog-web-app-bff (via data-service), not by this service. Every CATALOG_RESOURCE layer is resolved against the Raster Catalog before persisting; the request is rejected if any layer does not exist there. The id is not supplied by the caller: it is derived deterministically from the set of the Basemap's layer sources (catalog resources by productId + productType, external layers by url), so creating a Basemap whose layer sources match an existing one is rejected with 409. */
    post: operations['createBasemap'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/basemaps/import/validate': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Parse and validate a Basemap export package (ZIP) without persisting anything. Returns the reviewed Basemap - its thumbnail as a data URL, not yet hosted, and its `id` set to the placeholder 'DUMMY' (never a real identity) - with every catalog layer resolved against this environment's catalog and MapProxy. Resolution failures are reported, never silently dropped. */
    post: operations['validateBasemapImport'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/basemaps/{basemapId}': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Get a single Basemap */
    get: operations['getBasemap'];
    /** Fully replace a Basemap. The path identifies the Basemap being replaced; the id of the result is re-derived from the submitted layer sources, exactly as on create, so an update that adds, removes or re-sources a layer replaces the stored entry with one under a new id (changing the name, thumbnail, roles, layer order, opacity or layer ids does not change it). Every CATALOG_RESOURCE layer is resolved against the Raster Catalog before persisting; the request is rejected if any layer does not exist there. If the re-derived id already belongs to another Basemap, the update is rejected with 409 and nothing is changed. */
    put: operations['updateBasemap'];
    post?: never;
    /**
     * Delete a Basemap
     * @description Delete a Basemap. A Basemap that is the current default (isCurrent) cannot be deleted: the request is rejected with 409 and nothing is changed; make another Basemap the default first. Neither role is reassigned automatically, and deleting the last remaining Basemap is allowed.
     */
    delete: operations['deleteBasemap'];
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/basemaps/{basemapId}/export': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Export a Basemap as a self-contained, portable ZIP package (configuration + thumbnail binary; no Raster tiles/data). */
    get: operations['exportBasemap'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
};
export type webhooks = Record<string, never>;
export type components = {
  schemas: {
    /** @description MapProxy WMTS capability of a catalog layer. */
    capability: {
      /** @description Layer identifier */
      id: string;
      /** @description Styles available for the layer */
      style: {
        /** @description Style identifier value */
        value: string;
        /** @description Whether this style is the default style */
        isDefault: string | null;
      }[];
      /** @description MIME types supported by the layer */
      format: string[];
      /** @description TileMatrixSets available for the layer */
      tileMatrixSet: {
        /** @description Identifier of the TileMatrixSet */
        tileMatrixSetID: string;
        /** @description TileMatrix identifier per level */
        tileMatrixLabels: string[];
      }[];
      /** @description Resource URLs available for the layer */
      url: {
        /** @description MIME type of the resource */
        format: string;
        /** @description Type of the resource, e.g. tile */
        resourceType: string;
        /** @description URL template for the resource */
        template: string;
      }[];
    };
    /**
     * @description Serving protocol of an external layer. The supported values come from the shared imagery protocol list (WMS, WMTS, XYZ, OSM, MAPBOX_STYLE, BING_MAPS). Enforced by the service at request-validation time; the schema stays an open string here so the list can grow in `@map-colonies/types` without a spec change.
     * @enum {string}
     */
    protocol: 'WMS' | 'WMTS' | 'XYZ' | 'OSM' | 'MAPBOX_STYLE' | 'BING_MAPS';
    /**
     * @description Catalog domain of a catalog resource. Only RASTER is currently supported (VECTOR is future scope).
     * @enum {string}
     */
    domain: 'RASTER';
    /** @description Identifies a raster catalog product by productId + productType. This is also the persisted/portable identity - there is no environment-specific id. An empty or unrecognized productId (with a valid productType) still resolves the layer as UNRESOLVED rather than failing the request. */
    rasterUniqueness: {
      /** @description Raster catalog product id */
      productId: string;
      /**
       * @description Raster product type (wire values as in @map-colonies/types, e.g. Orthophoto)
       * @enum {string}
       */
      productType:
        | 'Orthophoto'
        | 'OrthophotoHistory'
        | 'OrthophotoBest'
        | 'RasterMap'
        | 'RasterMapBest'
        | 'RasterAid'
        | 'RasterAidBest'
        | 'RasterVector'
        | 'RasterVectorBest';
    };
    /** @description A persisted thumbnail reference. The binary image itself lives in data-service (uploaded via catalog-web-app-bff); only its URL is part of the Basemap configuration. */
    basemapThumbnail: {
      url: string;
    };
    /** @description The resolved catalog layer record (its product reference; all other record fields pass through). */
    layerRasterRecord: {
      /** @description Raster catalog product id */
      productId: string;
      /** @description Raster product type (wire values as in @map-colonies/types, e.g. Orthophoto) */
      productType: string;
    };
    /** @description A catalog resource reference, persisted and exported as one. Accepted by POST/PUT. */
    catalogResourceLayerSource: {
      /**
       * @description discriminator enum property added by openapi-typescript
       * @enum {string}
       */
      type: 'CATALOG_RESOURCE';
      domain: components['schemas']['domain'];
      uniqueness: components['schemas']['rasterUniqueness'];
    };
    /** @description Configuration for an externally-served layer. `protocol`/`name`/`url` are the only interpreted fields; additional provider-specific keys are accepted and stored as-is. */
    externalLayerDetails: {
      protocol: components['schemas']['protocol'];
      name: string;
      url: string;
      /** @description Provider-specific extra fields not covered by protocol/name/url (e.g. WMTS/XYZ options) */
      extras?: {
        [key: string]: unknown;
      };
    };
    /** @description An externally-served layer (not a catalog resource), persisted and exported as one. Accepted by POST/PUT. */
    externalLayerSource: {
      /**
       * @description discriminator enum property added by openapi-typescript
       * @enum {string}
       */
      type: 'EXTERNAL';
      details: components['schemas']['externalLayerDetails'];
    };
    /** @description A Basemap layer's source, as accepted by POST/PUT. */
    basemapLayerSourceInput: components['schemas']['catalogResourceLayerSource'] | components['schemas']['externalLayerSource'];
    basemapLayerInput: {
      id: string;
      /** @description Zero-based rendering order of this layer among the Basemap's layers; lower values render first (bottom). */
      order: number;
      /** @description Layer opacity, from 0 (fully transparent) to 1 (fully opaque). */
      opacity: number;
      /** @description Only meaningful for layer sources eligible for 3D model draping. Omitted entirely for ineligible sources - never sent as false/disabled. */
      shouldBeUsedInModelDraping?: boolean;
      source: components['schemas']['basemapLayerSourceInput'];
    };
    /** @description Same shape as a persisted Basemap, minus the server-assigned id. Catalog layer sources are references (no status, layer or capabilities). */
    basemapWriteInput: {
      name: string;
      thumbnail: components['schemas']['basemapThumbnail'];
      /** @description At most one Basemap may have isCurrent=true. Default for the Cesium map viewer. */
      isCurrent: boolean;
      /** @description At most one Basemap may have isForPreview=true. Default for OpenLayers preview viewers. Independent of isCurrent. */
      isForPreview: boolean;
      layers: components['schemas']['basemapLayerInput'][];
    };
    /** @description A catalog resource as returned by reads, write responses and the import review. Keeps its original reference; present only when status is RESOLVED, meaning both the catalog record and its map server capability were found. */
    catalogResourceLayerSourceOutput: {
      /** @enum {string} */
      type: 'CATALOG_RESOURCE';
      domain: components['schemas']['domain'];
      uniqueness: components['schemas']['rasterUniqueness'];
      /** @enum {string} */
      status: 'RESOLVED';
      layer: components['schemas']['layerRasterRecord'];
      capabilities: components['schemas']['capability'];
    };
    /** @description A catalog resource reference that could not be resolved against this environment (the catalog record, its map server capability, or both, were not found); layer and capabilities are null until the dangling reference is fixed. */
    catalogResourceLayerSourceOutputUnresolved: {
      /** @enum {string} */
      type: 'CATALOG_RESOURCE';
      domain: components['schemas']['domain'];
      uniqueness: components['schemas']['rasterUniqueness'];
      /** @enum {string} */
      status: 'UNRESOLVED';
      /** @enum {object|null} */
      layer: never | null;
      /** @enum {object|null} */
      capabilities: never | null;
    };
    /** @description An externally-served layer as returned by reads. External layers need no resolution, so status is always RESOLVED. */
    externalLayerSourceOutput: {
      /** @enum {string} */
      type: 'EXTERNAL';
      details: components['schemas']['externalLayerDetails'];
      /** @enum {string} */
      status: 'RESOLVED';
    };
    /** @description A Basemap layer's source, as returned by reads, write responses and the import review. */
    basemapLayerSourceOutput:
      | components['schemas']['catalogResourceLayerSourceOutput']
      | components['schemas']['catalogResourceLayerSourceOutputUnresolved']
      | components['schemas']['externalLayerSourceOutput'];
    /** @description A Basemap layer as returned by reads, write responses and the import review. A catalog source is RESOLVED only when both the catalog record and its map server capability were found (layer and capabilities are then set); otherwise it is UNRESOLVED and layer and capabilities are null. External sources are always RESOLVED. */
    basemapLayerOutput: {
      id: string;
      /** @description Zero-based rendering order of this layer among the Basemap's layers; lower values render first (bottom). */
      order: number;
      /** @description Layer opacity, from 0 (fully transparent) to 1 (fully opaque). */
      opacity: number;
      /** @description Only meaningful for layer sources eligible for 3D model draping. */
      shouldBeUsedInModelDraping?: boolean;
      source: components['schemas']['basemapLayerSourceOutput'];
    };
    /** @description A persisted Basemap: the write shape (name/thumbnail/isCurrent/isForPreview/layers) plus its server-assigned id. */
    basemap: {
      name: string;
      thumbnail: components['schemas']['basemapThumbnail'];
      /** @description At most one Basemap may have isCurrent=true. Default for the Cesium map viewer. */
      isCurrent: boolean;
      /** @description At most one Basemap may have isForPreview=true. Default for OpenLayers preview viewers. Independent of isCurrent. */
      isForPreview: boolean;
      layers: components['schemas']['basemapLayerOutput'][];
      id: string;
    };
    error: {
      message: string;
    };
    basemapId: string;
  };
  responses: {
    /** @description Bad Request */
    badRequest: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        'application/json': components['schemas']['error'];
      };
    };
    /** @description Not Found */
    notFound: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        'application/json': components['schemas']['error'];
      };
    };
    /** @description Conflict - a Basemap with the same id already exists (ids are derived from the Basemap's layer sources), or the Basemap is the current default and therefore cannot be deleted */
    conflict: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        'application/json': components['schemas']['error'];
      };
    };
    /** @description Bad Gateway - a dependency (e.g. the Raster Catalog) could not be reached */
    badGateway: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        'application/json': components['schemas']['error'];
      };
    };
  };
  parameters: {
    basemapId: components['schemas']['basemapId'];
  };
  requestBodies: never;
  headers: never;
  pathItems: never;
};
export type $defs = Record<string, never>;
export interface operations {
  listBasemaps: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description OK */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['basemap'][];
        };
      };
      400: components['responses']['badRequest'];
    };
  };
  createBasemap: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['basemapWriteInput'];
      };
    };
    responses: {
      /** @description Created */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['basemap'];
        };
      };
      400: components['responses']['badRequest'];
      409: components['responses']['conflict'];
      502: components['responses']['badGateway'];
    };
  };
  validateBasemapImport: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'multipart/form-data': {
          /**
           * Format: binary
           * @description The Basemap export ZIP package (basemap.json + thumbnail binary).
           */
          package: string;
        };
      };
    };
    responses: {
      /** @description OK */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['basemap'];
        };
      };
      400: components['responses']['badRequest'];
    };
  };
  getBasemap: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        basemapId: components['parameters']['basemapId'];
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description OK */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['basemap'];
        };
      };
      404: components['responses']['notFound'];
    };
  };
  updateBasemap: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        basemapId: components['parameters']['basemapId'];
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['basemapWriteInput'];
      };
    };
    responses: {
      /** @description OK */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['basemap'];
        };
      };
      400: components['responses']['badRequest'];
      404: components['responses']['notFound'];
      409: components['responses']['conflict'];
      502: components['responses']['badGateway'];
    };
  };
  deleteBasemap: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        basemapId: components['parameters']['basemapId'];
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description No Content */
      204: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      404: components['responses']['notFound'];
      409: components['responses']['conflict'];
    };
  };
  exportBasemap: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        basemapId: components['parameters']['basemapId'];
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description OK */
      200: {
        headers: {
          /** @description An `attachment` disposition naming the package after the Basemap, so a browser downloads it under a meaningful name. Non-ASCII names (e.g. Hebrew) are carried by the RFC 5987 `filename*` form alongside an ASCII `filename` fallback. */
          'Content-Disposition'?: string;
          [name: string]: unknown;
        };
        content: {
          'application/zip': string;
        };
      };
      404: components['responses']['notFound'];
    };
  };
}
export type TypedRequestHandlers = ImportedTypedRequestHandlers<paths, operations>;
