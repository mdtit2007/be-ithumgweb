import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Request, Response } from 'express';
import { ApiErrorResponse } from '../interfaces/api-response.interface';

interface NormalizedError {
  statusCode: number;
  message: string;
  errors?: unknown;
}

const DB_CONNECTION_ERROR_CODES = new Set(['P1001', 'P1002']);

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    const { statusCode, message, errors } = this.normalize(exception);

    if (statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(
        `${request.method} ${request.originalUrl} -> ${statusCode}: ${this.describe(exception)}`,
        exception instanceof Error ? exception.stack : undefined,
      );
    }

    if (response.headersSent) return;

    const body: ApiErrorResponse = {
      success: false,
      statusCode,
      message,
      ...(errors !== undefined && { errors }),
    };
    response.status(statusCode).json(body);
  }

  private normalize(exception: unknown): NormalizedError {
    if (exception instanceof HttpException) {
      return this.fromHttpException(exception);
    }

    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      return this.fromPrismaKnownError(exception);
    }

    if (exception instanceof Prisma.PrismaClientInitializationError) {
      return {
        statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
        message: 'Database connection error',
      };
    }

    return {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'Internal server error',
    };
  }

  private fromHttpException(exception: HttpException): NormalizedError {
    const statusCode = exception.getStatus();
    const res = exception.getResponse();

    if (typeof res === 'string') {
      return { statusCode, message: res };
    }

    const { message } = res as { message?: string | string[] };

    // class-validator (ValidationPipe) trả message là mảng chuỗi
    if (Array.isArray(message)) {
      return { statusCode, message: 'Validation failed', errors: message };
    }

    return { statusCode, message: message ?? exception.message };
  }

  private fromPrismaKnownError(
    error: Prisma.PrismaClientKnownRequestError,
  ): NormalizedError {
    if (DB_CONNECTION_ERROR_CODES.has(error.code)) {
      return {
        statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
        message: 'Database connection error',
      };
    }

    switch (error.code) {
      case 'P2002': {
        const target = error.meta?.target;
        const fields = Array.isArray(target) ? target.join(', ') : target;
        return {
          statusCode: HttpStatus.CONFLICT,
          message: fields
            ? `Unique constraint violated: ${String(fields)} already exists`
            : 'Unique constraint violated',
        };
      }
      case 'P2025':
        return {
          statusCode: HttpStatus.NOT_FOUND,
          message: 'Resource not found',
        };
      default:
        return {
          statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
          message: 'Database error',
        };
    }
  }

  private describe(exception: unknown): string {
    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      return `${exception.code} ${exception.message}`;
    }
    return exception instanceof Error ? exception.message : String(exception);
  }
}
