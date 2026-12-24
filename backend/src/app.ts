import Fastify, { type FastifyInstance, type FastifyRequest, type FastifyServerOptions } from 'fastify';
import { registerAdminRoutes } from './admin/routes.ts';
import type { AppContext } from './http/context.ts';
import { frameworkErrors, registerErrorHandling } from './http/errors.ts';
import { registerPublicRoutes } from './public/routes.ts';

/**
 * Admin URLs can carry the OAuth code and state, so their query strings are never logged. This covers
 * every spelling, matched or not: decoded, any case, any method.
 */
export function loggableUrl(url: string): string {
  const path = url.split(/[?#;]|%3f/i, 1)[0]!;
  let decoded = path;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return path;
  }
  return /admin/i.test(decoded) ? path : url;
}

function withSafeUrls(logger: NonNullable<FastifyServerOptions['logger']>) {
  const options = typeof logger === 'object' ? logger : {};
  const req = (request: FastifyRequest) => ({
    method: request.method,
    url: loggableUrl(request.url),
    host: request.host,
    remoteAddress: request.ip,
    remotePort: request.socket?.remotePort ?? 0,
  });
  return { ...options, serializers: { ...('serializers' in options ? options.serializers : {}), req } };
}

export async function buildApp(ctx: AppContext, options: FastifyServerOptions = {}): Promise<FastifyInstance> {
  const settings: FastifyServerOptions = { trustProxy: ctx.config.trustProxy, frameworkErrors, ...options };
  if (options.logger) settings.logger = withSafeUrls(options.logger);
  const app = Fastify(settings) as FastifyInstance;
  registerErrorHandling(app);
  // Separate scopes: hooks and plugins of one side never apply to the other.
  await app.register(async (scope) => registerPublicRoutes(scope, ctx), { prefix: '/api/v1' });
  await app.register(async (scope) => registerAdminRoutes(scope, ctx), { prefix: '/api/v1/admin' });
  return app;
}
