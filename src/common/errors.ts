import { StatusCodes } from 'http-status-codes';
import type { HttpError } from '@map-colonies/error-express-handler';

export class AppHttpError extends Error implements HttpError {
  public readonly statusCode: StatusCodes;

  public constructor(statusCode: StatusCodes, message: string, options?: ErrorOptions) {
    super(message, options);
    this.statusCode = statusCode;
    this.name = new.target.name;
  }
}

export class ValidationError extends AppHttpError {
  public constructor(message: string) {
    super(StatusCodes.BAD_REQUEST, message);
  }
}

export class NotFoundError extends AppHttpError {
  public constructor(message: string) {
    super(StatusCodes.NOT_FOUND, message);
  }
}

export class ConflictError extends AppHttpError {
  public constructor(message: string) {
    super(StatusCodes.CONFLICT, message);
  }
}

export class UpstreamServiceError extends AppHttpError {
  public readonly expose: boolean;

  public constructor(message: string, { expose = false, ...options }: ErrorOptions & { expose?: boolean } = {}) {
    super(StatusCodes.BAD_GATEWAY, message, options);
    this.expose = expose;
  }
}

export class CorruptPersistedDataError extends AppHttpError {
  public constructor(message: string) {
    super(StatusCodes.INTERNAL_SERVER_ERROR, message);
  }
}
