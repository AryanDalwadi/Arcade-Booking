import { createServer } from 'node:http';
import { installShutdown, log, publicConfig } from '@arcade/observability';
import { env } from './config/env';
import { Postgres } from './adapters/postgres';
import { createHttpApp } from './http/app';
import { backfillStaffProfiles, markMissingCheckouts, staffRoutes } from './application/routes';

const db = new Postgres(env.DATABASE_URL);
let acceptingTraffic = true;
let maintenanceTimer: NodeJS.Timeout | undefined;

const app = createHttpApp({
  dbReady: () => db.ready(),
  dependencyReady: () => true,
  acceptingTraffic: () => acceptingTraffic,
  routes: staffRoutes(db),
});
const server = createServer(app);

async function start() {
  server.listen(env.PORT, () => log('info', 'service.listen', {
    service: 'staff',
    port: env.PORT,
    config: publicConfig(env),
  }));
  try {
    const created = await backfillStaffProfiles(db);
    log('info', 'staff.backfill', { service: 'staff', created });
  } catch (error) {
    log('error', 'staff.backfill.failed', {
      service: 'staff',
      error: error instanceof Error ? error.message : String(error),
    });
  }
  maintenanceTimer = setInterval(() => void markMissingCheckouts(db).catch((error) => log('error', 'staff.maintenance.failed', {
    service: 'staff',
    error: error instanceof Error ? error.message : String(error),
  })), 60_000);
}

void start().catch((error) => {
  log('error', 'service.start.failed', {
    service: 'staff',
    error: error instanceof Error ? error.message : String(error),
  });
  process.exit(1);
});

installShutdown(server, {
  service: 'staff',
  stopAccepting: () => {
    acceptingTraffic = false;
  },
  closeResources: async () => {
    if (maintenanceTimer) clearInterval(maintenanceTimer);
    await db.close();
  },
});
