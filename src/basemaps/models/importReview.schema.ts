/* eslint-disable @typescript-eslint/naming-convention */
import { z } from 'zod';
import { BasemapThumbnailSchema } from '@map-colonies/app-shared';

export const ImportReviewBaseSchema = z
  .object({
    name: z.string(),
    isCurrent: z.boolean(),
    isForPreview: z.boolean(),
    thumbnail: BasemapThumbnailSchema.nullable().describe(
      'The thumbnail extracted from the imported package. Its `url` is a data URL (not yet hosted) during review - nothing is persisted until the import is confirmed through the regular Basemap creation flow. `null` when the package has no thumbnail.'
    ),
  })
  .describe(
    'A draft/review model of an imported package, resolved against this environment exactly like a GET. It is never itself persisted and must never be accepted by the Basemap write endpoints.'
  );
