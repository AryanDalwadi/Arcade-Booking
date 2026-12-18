import { createServer } from 'node:http';
import { installShutdown, log, publicConfig } from '@arcade/observability';
import { env } from './config/env';
import { Postgres } from './adapters/postgres';
import { KafkaAdapter } from './adapters/kafka';
import { RedisAdapter } from './adapters/redis';
import { CatalogClient } from './adapters/catalog';
import { InventoryClient } from './adapters/inventory';
import { LoyaltyClient } from './adapters/loyalty';
import { createHttpApp } from './http/app';
import { bookingRoutes, expireHeldBookings, handleBookingEvent } from './application/context';
import { backfillDocuments } from './application/documents';
import type { DocumentSources } from './application/receiptSnapshot';

const db = new Postgres(env.DATABASE_URL);
const kafka = new KafkaAdapter(env.KAFKA_CLIENT_ID, env.KAFKA_BROKERS.split(',').map((x) => x.trim()));
const redis = new RedisAdapter(env.REDIS_URL);
const catalog = new CatalogClient(env.CATALOG_SERVICE_URL);
const inventory = new InventoryClient(env.INVENTORY_SERVICE_URL);
const loyalty = new LoyaltyClient(env.LOYALTY_SERVICE_URL);
const documentSources: DocumentSources = {
  catalogUrl: env.CATALOG_SERVICE_URL,
  identityUrl: env.IDENTITY_SERVICE_URL,
  paymentUrl: env.PAYMENT_SERVICE_URL,
};
let dependencyReady = false;
let acceptingTraffic = true;
let relayTimer: NodeJS.Timeout | undefined;
let holdTimer: NodeJS.Timeout | undefined;
async function relayOutbox() {
  const pending = await db.query<{event_id:string;topic:string;payload:unknown}>(
    'SELECT event_id,topic,payload FROM outbox WHERE published_at IS NULL ORDER BY created_at LIMIT 50',
  );
  for (const row of pending.rows) {
    await kafka.publish(row.topic, row.payload);
    await db.query('UPDATE outbox SET published_at=now() WHERE event_id=$1 AND published_at IS NULL', [row.event_id]);
  }
}

async function connectDependencies() {
  while (acceptingTraffic && !dependencyReady) {
    try {
      await kafka.connectProducer();
      await kafka.consume(
        [
          'arcade.payment.completed.v1',
          'arcade.payment.failed.v1',
          'arcade.inventory.reserved.v1',
          'arcade.inventory.rejected.v1',
          'arcade.inventory.released.v1',
          'arcade.payment.refunded.v1',
        ],
        (event) => handleBookingEvent(db, event, documentSources),
      );
      await redis.connect();
      relayTimer = setInterval(() => void relayOutbox().catch((error) => log('error', 'outbox.relay.failed', {
        service: 'booking',
        error: error instanceof Error ? error.message : String(error),
      })), 1_000);
      dependencyReady = true;
    } catch (error) {
      dependencyReady = false;
      log('error', 'dependency.startup.failed', {
        service: 'booking',
        error: error instanceof Error ? error.message : String(error),
      });
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    }
  }
}

const app = createHttpApp({
  dbReady: () => db.ready(),
  dependencyReady: () => dependencyReady,
  acceptingTraffic: () => acceptingTraffic,
  routes: bookingRoutes(db, redis, catalog, inventory, catalog, loyalty, env.PAYMENT_SERVICE_URL, documentSources),
});
const server = createServer(app);
holdTimer = setInterval(() => void expireHeldBookings(db, loyalty, inventory).catch((error) => log('error', 'booking.hold.expire.failed', {
  service: 'booking',
  error: error instanceof Error ? error.message : String(error),
})), 5_000);
server.listen(env.PORT, () => {
  log('info', 'service.listen', {
    service: 'booking',
    port: env.PORT,
    config: publicConfig(env),
  });
  void (async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        await backfillDocuments(db, env.PAYMENT_SERVICE_URL, documentSources);
        return;
      } catch (error) {
        log('error', 'booking.documents.backfill.failed', {
          service: 'booking',
          error: error instanceof Error ? error.message : String(error),
        });
        await new Promise((resolve) => setTimeout(resolve, 2_000));
      }
    }
  })();
});
void connectDependencies();

installShutdown(server, {
  service: 'booking',
  stopAccepting: () => {
    acceptingTraffic = false;
    if (relayTimer) clearInterval(relayTimer);
    if (holdTimer) clearInterval(holdTimer);
  },
  closeResources: async () => {
    await Promise.allSettled([db.close(), kafka.close(), redis.close()]);
  },
});
