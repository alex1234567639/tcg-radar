// GitHub OAuth web flow for the single admin, sessions and CSRF.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AdminAuthConfig } from '../config.ts';
import { envelope, type AppContext } from '../http/context.ts';
import { ApiError } from '../http/errors.ts';
import { audit, transaction } from './db.ts';

const SESSION_COOKIE = 'tcg_admin_session';
const STATE_COOKIE = 'tcg_admin_oauth_state';
const COOKIE_PATH = '/api/v1/admin';
const STATE_COOKIE_PATH = '/api/v1/admin/auth';
const SESSION_MS = 7 * 86_400_000;
const STATE_MS = 10 * 60_000;
const MAX_PENDING_STATES = 1000;
const LOGIN_RATE_LIMIT = { max: 10, timeWindow: '1 minute' };
const GITHUB_TIMEOUT_MS = 10_000;

export interface Session {
  tokenHash: string;
  githubId: string;
  login: string;
  csrfToken: string;
}

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Admin routes need a session unless they say otherwise. */
    public?: boolean;
  }
  interface FastifyRequest {
    adminSession: Session | null;
  }
}

const sha256 = (value: string) => createHash('sha256').update(value).digest();
const same = (a: string, b: string) => timingSafeEqual(sha256(a), sha256(b));
const newToken = () => randomBytes(32).toString('base64url');
// Derived from the session token, so nothing extra is stored and it dies with the session.
const csrfTokenFor = (token: string) => createHmac('sha256', token).update('csrf').digest('base64url');

export function requireSession(request: FastifyRequest): Session {
  if (!request.adminSession) throw new ApiError('UNAUTHENTICATED', 'Sign in first');
  return request.adminSession;
}

/** Default deny: applies to every route of this scope, and to unknown paths under it. */
export function registerGuard(app: FastifyInstance, ctx: AppContext): void {
  app.decorateRequest('adminSession', null);
  app.addHook('onRequest', async (request, reply) => {
    reply.header('cache-control', 'no-store');
    if (request.routeOptions.config?.public) return;
    const auth = ctx.config.adminAuth;
    if (!auth) throw new ApiError('FORBIDDEN', 'Admin sign-in is not configured');

    const token = request.cookies[SESSION_COOKIE];
    if (!token) throw new ApiError('UNAUTHENTICATED', 'Sign in first');
    const tokenHash = sha256(token).toString('hex');
    const { rows } = await ctx.adminPool.query<{ github_id: string; login: string }>(
      'SELECT github_id, login FROM admin_sessions WHERE token_hash = $1 AND expires_at > $2',
      [tokenHash, ctx.now()],
    );
    const row = rows[0];
    if (!row) throw new ApiError('UNAUTHENTICATED', 'Sign in first');
    if (row.github_id !== auth.allowedGithubId) {
      await ctx.adminPool.query('DELETE FROM admin_sessions WHERE token_hash = $1', [tokenHash]);
      throw new ApiError('FORBIDDEN', 'This account is not the administrator');
    }

    const csrfToken = csrfTokenFor(token);
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
      const sent = request.headers['x-csrf-token'];
      if (request.headers.origin !== ctx.config.publicOrigin) throw new ApiError('FORBIDDEN', 'Wrong origin');
      if (typeof sent !== 'string' || !same(sent, csrfToken)) throw new ApiError('FORBIDDEN', 'Wrong CSRF token');
    }
    request.adminSession = { tokenHash, githubId: row.github_id, login: row.login, csrfToken };
  });
}

/** Returns null on any failure. The access token stays in this function and nothing here is logged. */
async function fetchGitHubUser(
  ctx: AppContext,
  auth: AdminAuthConfig,
  code: string,
  redirectUri: string,
): Promise<{ id: string; login: string } | null> {
  try {
    const signal = AbortSignal.timeout(GITHUB_TIMEOUT_MS);
    const tokenResponse = await ctx.fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({
        client_id: auth.clientId,
        client_secret: auth.clientSecret,
        code,
        redirect_uri: redirectUri,
      }),
      signal,
    });
    if (!tokenResponse.ok) return null;
    const { access_token: accessToken } = (await tokenResponse.json()) as { access_token?: unknown };
    if (typeof accessToken !== 'string' || accessToken === '') return null;
    const userResponse = await ctx.fetch('https://api.github.com/user', {
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${accessToken}`,
        'user-agent': 'tcg-radar',
      },
      signal,
    });
    if (!userResponse.ok) return null;
    const user = (await userResponse.json()) as { id?: unknown; login?: unknown };
    if (!Number.isSafeInteger(user.id) || typeof user.login !== 'string') return null;
    return { id: String(user.id), login: user.login };
  } catch {
    return null;
  }
}

export function registerAuthRoutes(app: FastifyInstance, ctx: AppContext): void {
  // State hash -> expiry. In memory: one server process, and a restart only means signing in again.
  const pending = new Map<string, number>();
  const secure = ctx.config.publicOrigin.startsWith('https:');
  const redirectUri = `${ctx.config.publicOrigin}/api/v1/admin/auth/callback`;
  const cookie = { httpOnly: true, sameSite: 'lax', secure } as const;
  const options = {
    exposeHeadRoute: false,
    // The callback URL carries the OAuth code and state; 'warn' keeps request lines out of the log.
    logLevel: 'warn',
    config: { public: true, rateLimit: LOGIN_RATE_LIMIT },
    // The browser navigates to these two, so being limited must land on a page, not on JSON.
    errorHandler: (error: unknown, _request: FastifyRequest, reply: FastifyReply) => {
      if ((error as { statusCode?: number }).statusCode !== 429) throw error;
      return reply.redirect('/admin/login?error=busy');
    },
  } as const;

  const configured = (): AdminAuthConfig => {
    if (!ctx.config.adminAuth) throw new ApiError('FORBIDDEN', 'Admin sign-in is not configured');
    return ctx.config.adminAuth;
  };

  app.get('/auth/login', options, async (_request, reply) => {
    const auth = configured();
    const now = ctx.now().getTime();
    for (const [key, expires] of pending) if (expires <= now) pending.delete(key);
    // Insertion order is age: drop the oldest rather than grow without bound.
    if (pending.size >= MAX_PENDING_STATES) pending.delete(pending.keys().next().value!);
    const state = newToken();
    pending.set(sha256(state).toString('hex'), now + STATE_MS);
    reply.setCookie(STATE_COOKIE, state, { ...cookie, path: STATE_COOKIE_PATH, maxAge: STATE_MS / 1000 });
    const url = new URL('https://github.com/login/oauth/authorize');
    url.search = new URLSearchParams({
      client_id: auth.clientId,
      redirect_uri: redirectUri,
      state,
      allow_signup: 'false',
    }).toString();
    return reply.redirect(url.href);
  });

  app.get('/auth/callback', options, async (request, reply) => {
    const auth = configured();
    const failed = (error: 'forbidden' | 'expired' | 'failed') => reply.redirect(`/admin/login?error=${error}`);
    const { state, code } = request.query as Record<string, unknown>;
    const expected = request.cookies[STATE_COOKIE];
    reply.clearCookie(STATE_COOKIE, { ...cookie, path: STATE_COOKIE_PATH });
    if (typeof state !== 'string' || !expected || !same(state, expected)) return failed('expired');
    const key = sha256(state).toString('hex');
    const expires = pending.get(key);
    pending.delete(key);
    if (expires === undefined || expires <= ctx.now().getTime()) return failed('expired');
    if (typeof code !== 'string' || code === '') return failed('failed');

    const user = await fetchGitHubUser(ctx, auth, code, redirectUri);
    if (!user) return failed('failed');
    if (user.id !== auth.allowedGithubId) return failed('forbidden');

    const token = newToken();
    const now = ctx.now();
    await transaction(ctx.adminPool, async (db) => {
      await db.query('DELETE FROM admin_sessions WHERE expires_at <= $1', [now]);
      await db.query(
        'INSERT INTO admin_sessions (token_hash, github_id, login, created_at, expires_at) VALUES ($1, $2, $3, $4, $5)',
        [sha256(token).toString('hex'), user.id, user.login.replaceAll('\0', ''), now, new Date(now.getTime() + SESSION_MS)],
      );
      await audit(db, user.id, 'session.create', `user:${user.id}`, now);
    });
    reply.setCookie(SESSION_COOKIE, token, { ...cookie, path: COOKIE_PATH, maxAge: SESSION_MS / 1000 });
    return reply.redirect('/admin');
  });

  app.get('/me', async (request) => {
    const { githubId, login, csrfToken } = requireSession(request);
    return envelope(ctx, { githubId, login, csrfToken });
  });

  app.post('/auth/logout', async (request: FastifyRequest, reply: FastifyReply) => {
    const session = requireSession(request);
    await transaction(ctx.adminPool, async (db) => {
      await db.query('DELETE FROM admin_sessions WHERE token_hash = $1', [session.tokenHash]);
      await audit(db, session.githubId, 'session.delete', `user:${session.githubId}`, ctx.now());
    });
    reply.clearCookie(SESSION_COOKIE, { ...cookie, path: COOKIE_PATH });
    return reply.code(204).send();
  });
}
