import { createServer } from 'node:http';
import { installShutdown, log, publicConfig } from '@arcade/observability';
import { env } from './config/env';
import { Postgres } from './adapters/postgres';
import { KafkaAdapter } from './adapters/kafka';
import { RedisAdapter } from './adapters/redis';
import { createHttpApp } from './http/app';
import { analyticsRoutes, handleEvent } from './application/context';
import { MemoryProjectionStore } from './projection/memory-store';

const db = new Postgres(env.DATABASE_URL);
const paymentDb = new Postgres(env.PAYMENT_DATABASE_URL);
const bookingDb = new Postgres(env.BOOKING_DATABASE_URL);
const catalogDb = new Postgres(env.CATALOG_DATABASE_URL);
const kafka = new KafkaAdapter(env.KAFKA_CLIENT_ID, env.KAFKA_BROKERS.split(',').map((x) => x.trim()));
const redis = new RedisAdapter(env.REDIS_URL);
const projection = env.ANALYTICS_PROJECTION === 'memory' ? new MemoryProjectionStore() : null;
let dependencyReady = false;
let acceptingTraffic = true;

async function connectDependencies() {
  try {
    await kafka.consume(['arcade.booking.created.v1','arcade.payment.completed.v1','arcade.payment.failed.v1','arcade.inventory.reserved.v1','arcade.inventory.rejected.v1','arcade.loyalty.earned.v1','arcade.loyalty.points-expiring.v1','arcade.loyalty.tier-changed.v1'], (event) => handleEvent(db, event, projection, env.ANALYTICS_VENUE_ID));
    dependencyReady = true;
  } catch (error) {
    dependencyReady = false;
    log('error', 'dependency.startup.failed', {
      service: 'analytics',
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

const app = createHttpApp({
  dbReady: () => db.ready(),
  dependencyReady: () => dependencyReady,
  acceptingTraffic: () => acceptingTraffic,
  routes: analyticsRoutes(db, projection, env.ANALYTICS_VENUE_ID, { payment: paymentDb, booking: bookingDb, catalog: catalogDb }),
});
const server = createServer(app);
server.listen(env.PORT, () => log('info', 'service.listen', {
  service: 'analytics',
  port: env.PORT,
  config: publicConfig(env),
}));
void connectDependencies();

installShutdown(server, {
  service: 'analytics',
  stopAccepting: () => {
    acceptingTraffic = false;
  },
  closeResources: async () => {
    await Promise.allSettled([db.close(), paymentDb.close(), bookingDb.close(), catalogDb.close(), kafka.close(), redis.close()]);
  },
});
