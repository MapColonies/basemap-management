import { inject, injectable } from 'tsyringe';
import type { Logger } from '@map-colonies/js-logger';
import { SERVICES } from '@common/constants';
import { NotFoundError, UpstreamServiceError } from '@common/errors';
import { basemapExportFileName } from '../packaging/exportFileName';
import { thumbnailExtension } from '../packaging/thumbnailMediaType';
import { readBasemapPackage } from '../packaging/basemapPackageReader';
import { writeBasemapPackage } from '../packaging/basemapPackageWriter';
import { BASEMAP_NOT_FOUND_MESSAGE, BasemapsManager } from './basemapsManager';
import { CatalogResourceResolver, type SourceResolver } from './catalogResourceResolver';
import type { Basemap, BasemapLayerInput, BasemapLayerOutput, PortableBasemap } from './types';

const IMPORT_ID = 'DUMMY';

export interface BasemapExportPackage {
  archive: Buffer;
  fileName: string;
}

@injectable()
export class BasemapImportExportManager {
  public constructor(
    @inject(BasemapsManager) private readonly basemapsManager: BasemapsManager,
    @inject(CatalogResourceResolver) private readonly resolver: CatalogResourceResolver,
    @inject(SERVICES.LOGGER) private readonly logger: Logger
  ) {}

  public async exportBasemap(basemapId: string): Promise<BasemapExportPackage> {
    this.logger.info({ msg: 'Exporting basemap', basemapId });
    const basemaps = await this.basemapsManager.listPersisted();
    const basemap = basemaps.find((candidate) => candidate.id === basemapId);
    if (!basemap) {
      this.logger.warn({ msg: 'Basemap to export was not found', basemapId });
      throw new NotFoundError(BASEMAP_NOT_FOUND_MESSAGE);
    }

    const thumbnailUnavailableMessage = `Failed to retrieve the thumbnail of basemap "${basemap.name}"`;
    const thumbnailResponse = await fetch(basemap.thumbnail.url).catch((error: unknown) => {
      this.logger.warn({ msg: 'Failed to retrieve the thumbnail of the basemap to export', basemapId, err: error });
      throw new UpstreamServiceError(thumbnailUnavailableMessage);
    });
    if (!thumbnailResponse.ok) {
      this.logger.warn({ msg: 'Failed to retrieve the thumbnail of the basemap to export', basemapId, status: thumbnailResponse.status });
      throw new UpstreamServiceError(thumbnailUnavailableMessage);
    }
    const thumbnailBuffer = Buffer.from(await thumbnailResponse.arrayBuffer());

    const extension = thumbnailExtension(thumbnailResponse.headers.get('content-type'), basemap.thumbnail.url);
    if (extension === undefined) {
      this.logger.warn({
        msg: 'Neither the content-type nor the file extension of the thumbnail of the basemap to export names an image type other than SVG',
        basemapId,
        contentType: thumbnailResponse.headers.get('content-type'),
      });
      throw new UpstreamServiceError(`Cannot tell the image format of the thumbnail of basemap "${basemap.name}"`);
    }

    const portable: PortableBasemap = {
      name: basemap.name,
      isCurrent: basemap.isCurrent,
      isForPreview: basemap.isForPreview,
      thumbnail: { file: `thumbnail.${extension}` },
      layers: basemap.layers,
    };

    const fileName = basemapExportFileName(basemap.name, basemap.id);
    this.logger.info({ msg: 'Basemap exported', basemapId, name: basemap.name, fileName });
    return { archive: await writeBasemapPackage(portable, thumbnailBuffer), fileName };
  }

  public async validateImport(archiveBuffer: Buffer): Promise<Basemap> {
    this.logger.info({ msg: 'Validating basemap import package', sizeBytes: archiveBuffer.length });
    const { portable, thumbnail } = await readBasemapPackage(archiveBuffer);

    const resolve = this.resolver.createScope();
    const layers = await Promise.all(portable.layers.map(async (layer) => this.toReviewLayer(layer, resolve)));

    this.logger.info({ msg: 'Basemap import package validated', name: portable.name, layerCount: layers.length });

    return {
      id: IMPORT_ID,
      name: portable.name,
      isCurrent: portable.isCurrent,
      isForPreview: portable.isForPreview,
      thumbnail: {
        url: `data:${thumbnail.mimeType};base64,${thumbnail.buffer.toString('base64')}`,
      },
      layers,
    };
  }

  private async toReviewLayer(layer: BasemapLayerInput, resolve: SourceResolver): Promise<BasemapLayerOutput> {
    const source = await resolve(layer.source);
    return {
      id: layer.id,
      order: layer.order,
      opacity: layer.opacity,
      shouldBeUsedInModelDraping: layer.shouldBeUsedInModelDraping,
      source,
    };
  }
}
