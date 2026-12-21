import { describe, it, expect } from 'vitest';
import { thumbnailExtension, thumbnailMediaType } from '@src/basemaps/packaging/thumbnailMediaType';

const URL_WITH_PNG_EXTENSION = 'http://data-service/pvc/files/basemaps/thumbnails/abc.png';

describe('thumbnailExtension', () => {
  it.each([
    ['image/png', 'png'],
    ['image/webp', 'webp'],
    ['image/jpeg', 'jpeg'],
    ['image/gif', 'gif'],
    ['image/avif', 'avif'],
    ['image/bmp', 'bmp'],
  ])('should take the extension from the %s content-type', (contentType, expected) => {
    expect(thumbnailExtension(contentType, 'http://example.com/thumb')).toBe(expected);
  });

  it('should ignore content-type parameters and casing.', () => {
    expect(thumbnailExtension('IMAGE/WEBP; charset=binary', 'http://example.com/thumb')).toBe('webp');
  });

  it('should fall back to the subtype for an image type mime-db does not list.', () => {
    expect(thumbnailExtension('image/x-made-up', 'http://example.com/thumb')).toBe('x-made-up');
  });

  it.each([
    ['the generic type data-service answers with', 'application/octet-stream'],
    ['no header at all', undefined],
    ['a null header', null],
    ['a non-image type', 'text/html'],
  ])('should fall back to the url extension when the response carries %s', (_label, contentType) => {
    expect(thumbnailExtension(contentType, URL_WITH_PNG_EXTENSION)).toBe('png');
  });

  it('should read the url extension past a query string and a fragment.', () => {
    expect(thumbnailExtension(undefined, 'http://example.com/a/thumb.jpg?v=3#top')).toBe('jpg');
  });

  it.each([
    ['the content-type is SVG', 'image/svg+xml', 'http://example.com/thumb'],
    ['the url names an SVG', undefined, 'http://example.com/thumb.svg'],
  ])('should refuse an SVG, whose rendering would run the script it may carry - %s', (_label, contentType, url) => {
    expect(thumbnailExtension(contentType, url)).toBeUndefined();
  });

  it.each([
    ['nothing describes the format', undefined, 'http://example.com/thumb'],
    ['the url extension is not an image one', 'text/plain', 'http://example.com/thumb.bin'],
    ['the url extension is unknown to mime-db', undefined, 'http://example.com/thumb.madeup'],
    ['the path is a directory', undefined, 'http://example.com/thumbnails/'],
  ])('should return undefined when %s', (_label, contentType, url) => {
    expect(thumbnailExtension(contentType, url)).toBeUndefined();
  });
});

describe('thumbnailMediaType', () => {
  it.each([
    ['thumbnail.png', 'image/png'],
    ['thumbnail.webp', 'image/webp'],
    ['thumbnail.jpg', 'image/jpeg'],
    ['thumbnail.jpeg', 'image/jpeg'],
    ['thumbnail.gif', 'image/gif'],
    ['thumbnail.avif', 'image/avif'],
    ['thumbnail.bmp', 'image/bmp'],
    ['thumbnail.TIFF', 'image/tiff'],
  ])('should read the media type of %s from its extension', (fileName, expected) => {
    expect(thumbnailMediaType(fileName)).toBe(expected);
  });

  it.each([
    ['an SVG, whose rendering would run the script it may carry', 'thumbnail.svg'],
    ['a name with no extension', 'thumbnail'],
    ['an extension that is not an image one', 'thumbnail.html'],
    ['an extension mime-db does not know', 'thumbnail.madeup'],
    ['an empty name', ''],
  ])('should return undefined for %s', (_label, fileName) => {
    expect(thumbnailMediaType(fileName)).toBeUndefined();
  });
});
