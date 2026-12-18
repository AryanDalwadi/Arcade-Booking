import { createServer } from 'node:http';
import { installShutdown, log, publicConfig } from '@arcade/observability';
import { env } from './config/env';
import { Postgres } from './adapters/postgres';
import { KafkaAdapter } from './adapters/kafka';
import { RedisAdapter } from './adapters/redis';
import { createHttpApp } from './http/app';
import { notificationRoutes, handleEvent } from './application/context';
import { SmtpMailer } from './adapters/mail';

const db = new Postgres(env.DATABASE_URL);
const kafka = new KafkaAdapter(env.KAFKA_CLIENT_ID, env.KAFKA_BROKERS.split(',').map((x) => x.trim()));
const redis = new RedisAdapter(env.REDIS_URL);
const mailer = SmtpMailer.fromUrl(env.SMTP_URL, env.MAIL_FROM);
let dependencyReady = false;
let acceptingTraffic = true;

async function connectDependencies() {
  while (acceptingTraffic && !dependencyReady) {
    try {
      await kafka.consume(['arcade.booking.created.v1','arcade.booking.rescheduled.v1','arcade.booking.cancellation-requested.v1','arcade.booking.cancellation-accepted.v1','arcade.booking.cancellation-rejected.v1','arcade.payment.completed.v1','arcade.payment.failed.v1','arcade.inventory.reserved.v1','arcade.inventory.rejected.v1','arcade.loyalty.earned.v1','arcade.loyalty.points-expiring.v1','arcade.loyalty.tier-changed.v1'], (event) => handleEvent(db, event, mailer));
      dependencyReady = true;
    } catch (error) {
      dependencyReady = false;
      log('error', 'dependency.startup.failed', {
        service: 'notification',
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
  routes: notificationRoutes(db),
});
const server = createServer(app);
server.listen(env.PORT, () => log('info', 'service.listen', {
  service: 'notification',
  port: env.PORT,
  config: publicConfig(env),
}));
void connectDependencies();

installShutdown(server, {
  service: 'notification',
  stopAccepting: () => {
    acceptingTraffic = false;
  },
  closeResources: async () => {
    await Promise.allSettled([db.close(), kafka.close(), redis.close()]);
  },
});
