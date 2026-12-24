import { buildApp } from './app.ts';
import { scheduleRateUpdates } from './cli/update-rates.ts';
import { loadConfig } from './config.ts';
import { createPool } from './db/pool.ts';
import type { AppContext } from './http/context.ts';

const config = loadConfig(process.env);
const pool = createPool(config.databaseUrl);
const adminPool = config.adminDatabaseUrl === config.databaseUrl ? pool : createPool(config.adminDatabaseUrl);

// The public routes hook their caches into invalidateCatalogue when they register.
const ctx: AppContext = {
  config, pool, adminPool, now: () => new Date(), fetch: globalThis.fetch, invalidateCatalogue: () => {},
};
const app = await buildApp(ctx, { logger: true });
let stopRateUpdates = () => {};
for (const p of new Set([pool, adminPool])) p.on('error', (error) => app.log.error(error));
app.addHook('onClose', async () => {
  stopRateUpdates();
  await Promise.all([...new Set([pool, adminPool])].map((p) => p.end()));
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void app.close());

await app.listen({ host: config.host, port: config.port });
// The last stored rates stay in use when an update fails.
stopRateUpdates = scheduleRateUpdates(ctx, (error) => app.log.warn({ err: error }, 'exchange rate update failed'));
