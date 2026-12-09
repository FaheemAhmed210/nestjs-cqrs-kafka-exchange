import { Catch, HttpException, HttpStatus, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';
import { InsufficientFundsError } from '../accounts/ledger.js';
import { DecimalError } from '../common/decimal.js';
import { OrderNotFoundError, OrderNotOpenError, OrderOwnershipError } from '../orders/errors.js';

/** Maps domain errors to HTTP status codes, so command handlers stay free of HTTP concerns. */
@Catch()
export class DomainErrorFilter implements ExceptionFilter {
  catch(err: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();

    if (err instanceof HttpException) {
      res.status(err.getStatus()).json(err.getResponse());
      return;
    }

    const status =
      err instanceof DecimalError || err instanceof RangeError
        ? HttpStatus.BAD_REQUEST
        : err instanceof InsufficientFundsError
          ? HttpStatus.UNPROCESSABLE_ENTITY
          : err instanceof OrderNotFoundError
            ? HttpStatus.NOT_FOUND
            : err instanceof OrderOwnershipError
              ? HttpStatus.FORBIDDEN
              : err instanceof OrderNotOpenError
                ? HttpStatus.CONFLICT
                : HttpStatus.INTERNAL_SERVER_ERROR;

    const message = status === HttpStatus.INTERNAL_SERVER_ERROR ? 'Internal server error' : (err as Error).message;
    if (status === HttpStatus.INTERNAL_SERVER_ERROR) console.error(err);
    res.status(status).json({ statusCode: status, message });
  }
}
