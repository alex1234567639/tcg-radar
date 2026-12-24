import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { registerAdminRoutes } from './admin/routes.ts';
import type { AppContext } from './http/context.ts';
import { registerErrorHandling } from './http/errors.ts';
import { registerPublicRoutes } from './public/routes.ts';

export async function buildApp(ctx: AppContext, options: FastifyServerOptions = {}): Promise<FastifyInstance> {
  const app = Fastify(options) as FastifyInstance;
  registerErrorHandling(app);
  // Separate scopes: hooks and plugins of one side never apply to the other.
  await app.register(async (scope) => registerPublicRoutes(scope, ctx), { prefix: '/api/v1' });
  await app.register(async (scope) => registerAdminRoutes(scope, ctx), { prefix: '/api/v1/admin' });
  return app;
}
