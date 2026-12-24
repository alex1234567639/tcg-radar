import type { Dataset } from './core/dataset.ts';

export interface AdminAuthConfig {
  clientId: string;
  clientSecret: string;
  /** GitHub's numeric user id. The login name can be changed or taken over, so it is never compared. */
  allowedGithubId: string;
}

export interface Config {
  dataset: Dataset;
  databaseUrl: string;
  /** Separate role for /admin. The public role must not be able to read card_images; see db/schema.sql. */
  adminDatabaseUrl: string;
  host: string;
  port: number;
  /** Origin that browsers use, e.g. https://example.com. OAuth callback, CSRF check and Secure cookies follow it. */
  publicOrigin: string;
  /** Null when any of the three variables is missing: every admin request is then refused. */
  adminAuth: AdminAuthConfig | null;
}

export class ConfigError extends Error {}

export function loadConfig(env: Readonly<Record<string, string | undefined>>): Config {
  const read = (name: string): string | null => env[name]?.trim() || null;
  const required = (name: string): string => {
    const value = read(name);
    if (value === null) throw new ConfigError(`${name} is not set`);
    return value;
  };

  const dataset = required('DATASET');
  if (dataset !== 'demo' && dataset !== 'real') throw new ConfigError('DATASET must be "demo" or "real"');

  const port = Number(read('PORT') ?? '3001');
  if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new ConfigError('PORT must be a port number');

  const origin = read('PUBLIC_ORIGIN') ?? 'http://localhost:3000';
  if (!URL.canParse(origin) || !/^https?:$/.test(new URL(origin).protocol)) {
    throw new ConfigError('PUBLIC_ORIGIN must be an http(s) origin');
  }

  const clientId = read('GITHUB_CLIENT_ID');
  const clientSecret = read('GITHUB_CLIENT_SECRET');
  const allowedGithubId = read('ADMIN_GITHUB_ID');
  if (allowedGithubId !== null && !/^[1-9]\d*$/.test(allowedGithubId)) {
    throw new ConfigError('ADMIN_GITHUB_ID must be the numeric GitHub user id, not the login name');
  }

  const databaseUrl = required('DATABASE_URL');
  return {
    dataset,
    databaseUrl,
    adminDatabaseUrl: read('ADMIN_DATABASE_URL') ?? databaseUrl,
    host: read('HOST') ?? '127.0.0.1',
    port,
    publicOrigin: new URL(origin).origin,
    adminAuth: clientId && clientSecret && allowedGithubId ? { clientId, clientSecret, allowedGithubId } : null,
  };
}
