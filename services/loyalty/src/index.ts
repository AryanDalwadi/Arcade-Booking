import { createServer } from 'node:http';
import { installShutdown, log, publicConfig } from '@arcade/observability';
import { env } from './config/env';
import { Postgres } from './adapters/postgres';
import { KafkaAdapter } from './adapters/kafka';
import { createHttpApp } from './http/app';
import { handleLoyaltyEvent, loyaltyRoutes, runLoyaltyMaintenance } from './application/routes';

const db = new Postgres(env.DATABASE_URL);
const kafka = new KafkaAdapter(env.KAFKA_CLIENT_ID, env.KAFKA_BROKERS.split(',').map((item) => item.trim()));
let dependencyReady = false;
let acceptingTraffic = true;
let relayTimer: NodeJS.Timeout | undefined;
let maintenanceTimer: NodeJS.Timeout | undefined;

async function relayOutbox() {
  const pending = await db.query<{ event_id: string; topic: string; payload: unknown }>(
    'SELECT event_id, topic, payload FROM outbox WHERE published_at IS NULL ORDER BY created_at LIMIT 50',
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
          'arcade.booking.confirmed.v1',
          'arcade.booking.cancelled.v1',
          'arcade.booking.completed.v1',
          'arcade.booking.payment-failed.v1',
          'arcade.payment.refunded.v1',
        ],
        (event) => handleLoyaltyEvent(db, event),
      );
      relayTimer = setInterval(() => void relayOutbox().catch((error) => log('error', 'outbox.relay.failed', {
        service: 'loyalty',
        error: error instanceof Error ? error.message : String(error),
      })), 1_000);
      maintenanceTimer = setInterval(() => void runLoyaltyMaintenance(db).catch((error) => log('error', 'loyalty.maintenance.failed', {
        service: 'loyalty',
        error: error instanceof Error ? error.message : String(error),
      })), 60_000);
      dependencyReady = true;
    } catch (error) {
      dependencyReady = false;
      log('error', 'dependency.startup.failed', { service: 'loyalty', error: error instanceof Error ? error.message : String(error) });
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    }
  }
}

const app = createHttpApp({
  dbReady: () => db.ready(),
  dependencyReady: () => dependencyReady,
  acceptingTraffic: () => acceptingTraffic,
  routes: loyaltyRoutes(db),
});
const server = createServer(app);
server.listen(env.PORT, () => log('info', 'service.listen', { service: 'loyalty', port: env.PORT, config: publicConfig(env) }));
void connectDependencies();

installShutdown(server, {
  service: 'loyalty',
  stopAccepting: () => { acceptingTraffic = false; },
  closeResources: async () => {
    if (relayTimer) clearInterval(relayTimer);
    if (maintenanceTimer) clearInterval(maintenanceTimer);
    await Promise.allSettled([db.close(), kafka.close()]);
  },
});
