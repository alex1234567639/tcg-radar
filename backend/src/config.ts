import { isIP } from 'node:net';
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
  /** Addresses whose X-Forwarded-For is believed: IPs, CIDR ranges or proxy-addr's named ranges. */
  trustProxy: string[];
  /** Null when any of the three variables is missing: every admin request is then refused. */
  adminAuth: AdminAuthConfig | null;
}

export class ConfigError extends Error {}

const PROXY_RANGES = ['loopback', 'linklocal', 'uniquelocal'];

/** A named range, an IP or a CIDR range. A /0 range is refused: it would let anyone claim any address. */
function isProxyAddress(entry: string): boolean {
  if (PROXY_RANGES.includes(entry)) return true;
  const [address = '', prefix, ...rest] = entry.split('/');
  const family = isIP(address);
  if (family === 0 || rest.length > 0) return false;
  if (prefix === undefined) return true;
  return /^[1-9]\d{0,2}$/.test(prefix) && Number(prefix) <= (family === 4 ? 32 : 128);
}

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

  const trustProxy = (read('TRUST_PROXY') ?? 'loopback').split(',').map((entry) => entry.trim());
  if (!trustProxy.every(isProxyAddress)) {
    throw new ConfigError('TRUST_PROXY must list IP addresses, CIDR ranges, loopback, linklocal or uniquelocal');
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
    trustProxy,
    adminAuth: clientId && clientSecret && allowedGithubId ? { clientId, clientSecret, allowedGithubId } : null,
  };
}
