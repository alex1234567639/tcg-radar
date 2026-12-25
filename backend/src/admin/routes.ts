import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../http/context.ts';
import { ApiError } from '../http/errors.ts';
import { registerAuthRoutes, registerGuard } from './auth.ts';
import { registerCardRoutes } from './cards.ts';
import { registerImportRoutes } from './imports.ts';
import { registerPasteRoutes } from './pastes.ts';
import { registerReviewRoutes } from './reviews.ts';
import { registerSaleRoutes } from './sales.ts';

export async function registerAdminRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  await app.register(cookie);
  // Before the limiter, so that the guard and its headers also cover refused requests.
  registerGuard(app, ctx);
  await app.register(rateLimit, { global: false });
  // Set in this scope so that the guard runs before an unknown path is answered.
  app.setNotFoundHandler(() => {
    throw new ApiError('NOT_FOUND', 'No such endpoint');
  });
  registerAuthRoutes(app, ctx);
  registerSaleRoutes(app, ctx);
  await registerImportRoutes(app, ctx);
  registerReviewRoutes(app, ctx);
  registerPasteRoutes(app, ctx);
  // After the imports, which register the multipart parser.
  registerCardRoutes(app, ctx);
}
