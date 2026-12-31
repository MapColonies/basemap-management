import express, { json, Router, type NextFunction, type Request, type Response } from 'express';
import compression from 'compression';
import httpStatus from 'http-status-codes';
import { memoryStorage } from 'multer';
import { OpenapiViewerRouter } from '@map-colonies/openapi-express-viewer';
import { getErrorHandlerMiddleware } from '@map-colonies/error-express-handler';
import { middleware as OpenApiMiddleware } from 'express-openapi-validator';
import { inject, injectable } from 'tsyringe';
import type { Logger } from '@map-colonies/js-logger';
import { httpLogger } from '@map-colonies/express-access-log-middleware';
import { collectMetricsExpressMiddleware } from '@map-colonies/prometheus';
import { Registry } from 'prom-client';
import type { ConfigType } from '@common/config';
import { SERVICES } from '@common/constants';
import { UpstreamServiceError } from '@common/errors';
import type { IBasemapManagementEnv } from '@common/env';
import { BASEMAPS_ROUTER_SYMBOL } from './basemaps/routes/basemapsRouter';

const BASEMAPS_BASE_PATH = '/basemaps';
const MULTIPART_CONTENT_TYPE = 'multipart/form-data';
// eslint-disable-next-line @typescript-eslint/no-magic-numbers
const MULTIPART_ENVELOPE_ALLOWANCE_BYTES = 64 * 1024;

function rejectOversizedMultipartBody(maxFileSizeBytes: number, logger: Logger) {
  const maxBodyBytes = maxFileSizeBytes + MULTIPART_ENVELOPE_ALLOWANCE_BYTES;
  return (req: Request, res: Response, next: NextFunction): void => {
    const contentType = req.headers['content-type'];
    const declaredLength = Number(req.headers['content-length']);
    const isOversizedMultipart =
      contentType?.toLowerCase().includes(MULTIPART_CONTENT_TYPE) === true && Number.isFinite(declaredLength) && declaredLength > maxBodyBytes;

    if (!isOversizedMultipart) {
      next();
      return;
    }

    logger.warn({ msg: 'Refused an upload on its declared length', declaredLength, maxFileSizeBytes });
    res.status(httpStatus.REQUEST_TOO_LONG).json({ message: `The uploaded file exceeds the maximum allowed size of ${maxFileSizeBytes} bytes` });
  };
}

function sendExposedUpstreamError(error: unknown, _req: Request, res: Response, next: NextFunction): void {
  if (!(error instanceof UpstreamServiceError && error.expose)) {
    next(error);
    return;
  }
  res.err = error;
  res.status(error.statusCode).json({ message: error.message });
}

@injectable()
export class ServerBuilder {
  private readonly serverInstance: express.Application;

  public constructor(
    @inject(SERVICES.CONFIG) private readonly config: ConfigType,
    @inject(SERVICES.LOGGER) private readonly logger: Logger,
    @inject(SERVICES.METRICS) private readonly metricsRegistry: Registry,
    @inject(SERVICES.BASEMAP_MANAGEMENT_ENV) private readonly basemapManagementEnv: IBasemapManagementEnv,
    @inject(BASEMAPS_ROUTER_SYMBOL) private readonly basemapsRouter: Router
  ) {
    this.serverInstance = express();
  }

  public build(): express.Application {
    this.registerPreRoutesMiddleware();
    this.buildRoutes();
    this.registerPostRoutesMiddleware();

    return this.serverInstance;
  }

  private buildDocsRoutes(): void {
    const openapiRouter = new OpenapiViewerRouter({
      ...this.config.get('openapiConfig'),
      filePathOrSpec: this.config.get('openapiConfig.filePath'),
    });
    openapiRouter.setup();
    this.serverInstance.use(this.config.get('openapiConfig.basePath'), openapiRouter.getRouter());
  }

  private buildRoutes(): void {
    this.serverInstance.use(BASEMAPS_BASE_PATH, this.basemapsRouter);
    this.buildDocsRoutes();
  }

  private registerPreRoutesMiddleware(): void {
    this.serverInstance.use(collectMetricsExpressMiddleware({ registry: this.metricsRegistry }));
    this.serverInstance.use(httpLogger({ logger: this.logger, ignorePaths: ['/metrics'] }));

    if (this.config.get('server.response.compression.enabled')) {
      this.serverInstance.use(compression(this.config.get('server.response.compression.options') as unknown as compression.CompressionFilter));
    }

    this.serverInstance.use(json(this.config.get('server.request.payload')));

    const ignorePathRegex = new RegExp(`^${this.config.get('openapiConfig.basePath')}/.*`, 'i');
    const apiSpecPath = this.config.get('openapiConfig.filePath');
    const { uploadLimits } = this.basemapManagementEnv;
    const multipartSizeLimitBytes = uploadLimits.maxSizeBytes;

    this.serverInstance.use(rejectOversizedMultipartBody(multipartSizeLimitBytes, this.logger));
    this.serverInstance.use(
      OpenApiMiddleware({
        apiSpec: apiSpecPath,
        validateRequests: true,
        ignorePaths: ignorePathRegex,
        fileUploader: { storage: memoryStorage(), limits: { fileSize: multipartSizeLimitBytes } },
      })
    );
  }

  private registerPostRoutesMiddleware(): void {
    this.serverInstance.use(sendExposedUpstreamError);
    this.serverInstance.use(getErrorHandlerMiddleware());
  }
}
