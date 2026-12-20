import mimeTypes from 'mime-types';

const SVG_MEDIA_TYPE = 'image/svg+xml';
const IMAGE_MEDIA_TYPE_PATTERN = /^image\/(?<subtype>[a-z0-9][a-z0-9.+-]*)$/u;

function asImageMediaType(value: string | false | null | undefined): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const mediaType = (value.split(';')[0] ?? '').trim().toLowerCase();
  if (mediaType === SVG_MEDIA_TYPE || !IMAGE_MEDIA_TYPE_PATTERN.test(mediaType)) {
    return undefined;
  }
  return mediaType;
}

function urlFileExtension(url: string): string | undefined {
  const path = url.split(/[?#]/u)[0] ?? '';
  const fileName = path.slice(path.lastIndexOf('/') + 1);
  const dotIndex = fileName.lastIndexOf('.');
  const extension = dotIndex > 0 ? fileName.slice(dotIndex + 1) : '';
  return extension.length > 0 ? extension : undefined;
}

function thumbnailExtension(contentTypeHeader: string | null | undefined, thumbnailUrl: string): string | undefined {
  const headerMediaType = asImageMediaType(contentTypeHeader);
  if (headerMediaType !== undefined) {
    const known = mimeTypes.extension(headerMediaType);
    return known === false ? IMAGE_MEDIA_TYPE_PATTERN.exec(headerMediaType)?.groups?.subtype : known;
  }

  const extension = urlFileExtension(thumbnailUrl);
  return extension !== undefined && asImageMediaType(mimeTypes.lookup(extension)) !== undefined ? extension : undefined;
}

function thumbnailMediaType(fileName: string): string | undefined {
  return asImageMediaType(mimeTypes.lookup(fileName));
}

export { thumbnailExtension, thumbnailMediaType };
