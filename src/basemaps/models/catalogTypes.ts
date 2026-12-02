/* eslint-disable @typescript-eslint/naming-convention */
import type { z } from 'zod';
import { RasterUniquenessSchema } from '@map-colonies/app-shared';

export const LayerRasterRecordSchema = RasterUniquenessSchema.passthrough().describe(
  'The resolved catalog layer record (its product reference; all other record fields pass through).'
);
export type LayerRasterRecord = z.infer<typeof LayerRasterRecordSchema>;
