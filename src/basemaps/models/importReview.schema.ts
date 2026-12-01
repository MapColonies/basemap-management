/* eslint-disable @typescript-eslint/naming-convention */
import { z } from 'zod';

const IMPORT_THUMBNAIL_MIME_TYPES = ['image/png', 'image/webp'] as const;

export const ImportReviewThumbnailSchema = z.discriminatedUnion('included', [
  z.object({
    included: z.literal(true),
    width: z.number().int(),
    height: z.number().int(),
    mimeType: z.enum(IMPORT_THUMBNAIL_MIME_TYPES),
    dataBase64: z.string().describe('The thumbnail binary, base64-encoded, for direct use as in-memory editor state.'),
  }),
  z.object({ included: z.literal(false) }),
]);

export const ImportReviewBaseSchema = z
  .object({
    name: z.string(),
    isCurrent: z.boolean(),
    isForPreview: z.boolean(),
    thumbnail: ImportReviewThumbnailSchema,
  })
  .describe(
    'A draft/review model of an imported package, resolved against this environment exactly like a GET. It is never itself persisted and must never be accepted by the Basemap write endpoints.'
  );
