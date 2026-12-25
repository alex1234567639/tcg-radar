import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

const STATUS = {
  INVALID_PARAMETER: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  CARD_NOT_FOUND: 404,
  SALE_NOT_FOUND: 404,
  NOT_FOUND: 404,
  DUPLICATE_LISTING: 409,
  ALREADY_RESOLVED: 409,
  DUPLICATE_CARD: 409,
  CONFIRMATION_REQUIRED: 409,
  CARD_HAS_SALES: 409,
  CARD_CHANGED: 409,
  SALE_CHANGED: 409,
  PLAN_CHANGED: 409,
  FILE_TOO_LARGE: 413,
  VALIDATION_FAILED: 422,
  TOO_MANY_REQUESTS: 429,
  INTERNAL: 500,
} as const;

export type ErrorCode = keyof typeof STATUS;

/** Thrown by route handlers; becomes the error body described in docs/API.md. */
export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly details: readonly unknown[];

  constructor(code: ErrorCode, message: string, details: readonly unknown[] = []) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.details = details;
  }

  get status(): number {
    return STATUS[this.code];
  }
}

const body = (code: ErrorCode, message: string, details: readonly unknown[] = []) => ({ error: { code, message, details } });

/**
 * Errors Fastify raises before routing (a URL such as %ZZ). Its own reply has another shape and repeats
 * the URL, so the answer says nothing about the request.
 */
export function frameworkErrors(_error: Error, _request: FastifyRequest, reply: FastifyReply): void {
  reply.code(400).send(body('INVALID_PARAMETER', 'Malformed request'));
}

export function registerErrorHandling(app: FastifyInstance): void {
  app.setNotFoundHandler((_request, reply) => reply.code(404).send(body('NOT_FOUND', 'No such endpoint')));
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ApiError) return reply.code(error.status).send(body(error.code, error.message, error.details));
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 413) return reply.code(413).send(body('FILE_TOO_LARGE', 'Request body is too large'));
    if (status === 429) return reply.code(429).send(body('TOO_MANY_REQUESTS', 'Too many requests'));
    if (status !== undefined && status >= 400 && status < 500) {
      return reply.code(400).send(body('INVALID_PARAMETER', 'Malformed request'));
    }
    request.log.error(error);
    return reply.code(500).send(body('INTERNAL', 'Internal error'));
  });
}
