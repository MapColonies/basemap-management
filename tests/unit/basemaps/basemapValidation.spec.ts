import { describe, it, expect } from 'vitest';
import { Domain, ProductType } from '@map-colonies/types';
import { SourceType } from '@map-colonies/app-shared';
import { validateBasemapWriteInput } from '@src/basemaps/models/basemapValidation';
import type { BasemapLayerInput, BasemapWriteInput } from '@src/basemaps/models/types';

function baseInput(): BasemapWriteInput {
  return {
    name: 'Satellite Europe',
    thumbnail: { url: 'https://example.com/thumb.png' },
    isCurrent: false,
    isForPreview: false,
    layers: [
      {
        id: 'layer-1',
        order: 0,
        opacity: 1,
        source: {
          type: SourceType.CATALOG_RESOURCE,
          domain: Domain.RASTER,
          uniqueness: { productId: '12345', productType: ProductType.ORTHOPHOTO },
        },
      },
      {
        id: 'layer-2',
        order: 1,
        opacity: 0.7,
        source: { type: SourceType.EXTERNAL, details: { protocol: 'XYZ', name: 'Google Satellite', url: 'https://example.com/{z}/{x}/{y}' } },
      },
    ],
  };
}

function layerAt(input: BasemapWriteInput, index: number): BasemapLayerInput {
  const layer = input.layers[index];
  if (!layer) {
    throw new Error(`test setup error: no layer at index ${index}`);
  }
  return layer;
}

describe('validateBasemapWriteInput', () => {
  it('should accept a well-formed input', () => {
    expect(() => validateBasemapWriteInput(baseInput())).not.toThrow();
  });

  it('should reject an empty name', () => {
    const input = { ...baseInput(), name: '   ' };

    expect(() => validateBasemapWriteInput(input)).toThrow(/name/);
  });

  it('should reject a missing thumbnail url', () => {
    const input = { ...baseInput(), thumbnail: { url: '' } };

    expect(() => validateBasemapWriteInput(input)).toThrow(/thumbnail/);
  });

  it('should reject opacity above 1', () => {
    const input = baseInput();
    layerAt(input, 0).opacity = 1.5;

    expect(() => validateBasemapWriteInput(input)).toThrow(/opacity/);
  });

  it('should reject opacity below 0', () => {
    const input = baseInput();
    layerAt(input, 0).opacity = -0.1;

    expect(() => validateBasemapWriteInput(input)).toThrow(/opacity/);
  });

  it.each([
    ['an empty productId', { productId: '', productType: ProductType.ORTHOPHOTO }],
    ['an unrecognized productType', { productId: '12345', productType: 'NotARealProductType' as ProductType }],
  ])('should accept a CATALOG_RESOURCE layer with %s - it resolves as UNRESOLVED instead of failing the request', (_label, uniqueness) => {
    const input = baseInput();
    input.layers[0] = { ...layerAt(input, 0), source: { type: SourceType.CATALOG_RESOURCE, domain: Domain.RASTER, uniqueness } };

    expect(() => validateBasemapWriteInput(input)).not.toThrow();
  });

  it.each<[string, unknown]>([
    ['a null productId', { productId: null, productType: ProductType.ORTHOPHOTO }],
    ['no productId', { productType: ProductType.ORTHOPHOTO }],
    ['no productType', { productId: '12345' }],
    ['an empty uniqueness', {}],
  ])('should reject a CATALOG_RESOURCE layer with %s - productId/productType are required', (_label, uniqueness) => {
    const input = baseInput();
    input.layers[0] = { ...layerAt(input, 0), source: { type: SourceType.CATALOG_RESOURCE, domain: Domain.RASTER, uniqueness } } as BasemapLayerInput;

    expect(() => validateBasemapWriteInput(input)).toThrow();
  });

  it('should reject an EXTERNAL layer with an unrecognized protocol', () => {
    const input = baseInput();
    input.layers[1] = {
      ...layerAt(input, 1),
      source: { type: SourceType.EXTERNAL, details: { protocol: 'FTP', name: 'n', url: 'https://example.com' } },
    };

    expect(() => validateBasemapWriteInput(input)).toThrow(/protocol/);
  });

  it('should reject an EXTERNAL layer missing details.name', () => {
    const input = baseInput();
    input.layers[1] = {
      ...layerAt(input, 1),
      source: { type: SourceType.EXTERNAL, details: { protocol: 'XYZ', name: '', url: 'https://example.com' } },
    };

    expect(() => validateBasemapWriteInput(input)).toThrow(/name/);
  });

  it('should reject an EXTERNAL layer missing details.url', () => {
    const input = baseInput();
    input.layers[1] = { ...layerAt(input, 1), source: { type: SourceType.EXTERNAL, details: { protocol: 'XYZ', name: 'n', url: '' } } };

    expect(() => validateBasemapWriteInput(input)).toThrow(/url/);
  });

  it('should accept EXTERNAL details carrying additional provider-specific keys under extras', () => {
    const input = baseInput();
    input.layers[1] = {
      ...layerAt(input, 1),
      source: {
        type: SourceType.EXTERNAL,
        details: { protocol: 'WMTS', name: 'n', url: 'https://example.com', extras: { layer: 'ortho', matrixSet: 'EPSG:3857' } },
      },
    };

    expect(() => validateBasemapWriteInput(input)).not.toThrow();
  });

  it('should reject duplicate layer ids', () => {
    const input = baseInput();
    input.layers[1] = { ...layerAt(input, 1), id: layerAt(input, 0).id };

    expect(() => validateBasemapWriteInput(input)).toThrow(`duplicate layer id "${layerAt(input, 0).id}" (layers at positions 0, 1)`);
  });

  it('should reject duplicate layer orders', () => {
    const input = baseInput();
    input.layers[1] = { ...layerAt(input, 1), order: layerAt(input, 0).order };

    expect(() => validateBasemapWriteInput(input)).toThrow(
      `duplicate layer order ${layerAt(input, 0).order} (layers "${layerAt(input, 0).id}", "${layerAt(input, 1).id}")`
    );
  });
});
