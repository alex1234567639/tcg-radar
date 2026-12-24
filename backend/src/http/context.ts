import type { Pool } from 'pg';
import type { Config } from '../config.ts';
import { toTokyoDate } from '../core/dates.ts';
import type { TokyoDate } from '../core/types.ts';

/** What route modules receive. Tests replace `now` and `fetch`. */
export interface AppContext {
  config: Config;
  /** Public endpoints. */
  pool: Pool;
  /** Everything under /admin. */
  adminPool: Pool;
  now: () => Date;
  fetch: typeof globalThis.fetch;
  /** Admin writes that touch cards or sales call this, so cached search data is rebuilt. */
  invalidateCatalogue: () => void;
}

export interface Envelope<T> {
  meta: { isDemo: boolean; today: TokyoDate };
  data: T;
}

export function envelope<T>(ctx: AppContext, data: T): Envelope<T> {
  return { meta: { isDemo: ctx.config.dataset === 'demo', today: toTokyoDate(ctx.now()) }, data };
}
