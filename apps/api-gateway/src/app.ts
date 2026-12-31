import { randomUUID } from 'node:crypto';
import cors from 'cors';
import express, { type ErrorRequestHandler, type RequestHandler } from 'express';
import helmet from 'helmet';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { requireAnyRole } from '@arcade/service-auth';
import { isPublicInventoryRead, verifyJwt } from './auth.js';
import type { GatewayConfig } from './config.js';
import { MemoryRateLimitStore, rateLimit, type RateLimitStore } from './rate-limit.js';

type ApiError = { success: false; message: string; code?: string };

const services = [
  ['identity', 'IDENTITY_SERVICE_URL'],
  ['catalog', 'CATALOG_SERVICE_URL'],
  ['booking', 'BOOKING_SERVICE_URL'],
  ['payment', 'PAYMENT_SERVICE_URL'],
  ['notification', 'NOTIFICATION_SERVICE_URL'],
  ['inventory', 'INVENTORY_SERVICE_URL'],
  ['analytics', 'ANALYTICS_SERVICE_URL'],
  ['loyalty', 'LOYALTY_SERVICE_URL'],
  ['staff', 'STAFF_SERVICE_URL'],
  ['ai', 'AI_SERVICE_URL'],
] as const;

export function createApp(
  config: GatewayConfig,
  store: RateLimitStore = new MemoryRateLimitStore(),
  isAccepting: () => boolean = () => true,
) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.TRUST_PROXY);
  const correlation: RequestHandler = (request, response, next) => {
    const supplied = request.header('x-correlation-id')?.trim();
    const correlationId = supplied && supplied.length <= 128 ? supplied : randomUUID();
    request.headers['x-correlation-id'] = correlationId;
    response.setHeader('x-correlation-id', correlationId);
    next();
  };
  app.use(correlation);
  app.use(helmet());
  app.use(cors({
    origin(origin, callback) {
      if (!origin || config.corsOrigins.includes('*') || config.corsOrigins.includes(origin)) callback(null, true);
      else callback(new Error('Origin is not allowed by CORS'));
    },
    credentials: true,
    exposedHeaders: ['x-correlation-id', 'RateLimit-Limit', 'RateLimit-Remaining', 'RateLimit-Reset'],
  }));
  app.get('/health/live', (_request, response) => {
    response.json({
      status: 'ok',
      service: 'api-gateway',
      timestamp: new Date().toISOString(),
    });
  });
  app.get('/health', (_request, response) => {
    if (!isAccepting()) {
      response.status(503).json({
        status: 'draining',
        service: 'api-gateway',
        timestamp: new Date().toISOString(),
      });
      return;
    }
    response.json({
      status: 'ok',
      service: 'api-gateway',
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });
  app.use(rateLimit({ store, windowMs: config.RATE_LIMIT_WINDOW_MS, max: config.RATE_LIMIT_MAX }));

  app.use(verifyJwt(config));
  const staffOrAdmin = requireAnyRole('ADMIN', 'STAFF');
  const adminOnly = requireAnyRole('ADMIN');
  app.use('/api/identity/users', (request, response, next) =>
    request.method === 'GET'
      ? staffOrAdmin(request, response, next)
      : adminOnly(request, response, next));
  app.use('/api/identity/customers', staffOrAdmin);
  app.use('/api/identity/user-groups', (request, response, next) =>
    request.method === 'GET'
      ? staffOrAdmin(request, response, next)
      : adminOnly(request, response, next));
  app.use('/api/identity/menus', staffOrAdmin);
  app.use('/api/identity/menu-rights', staffOrAdmin);
  app.use('/api/identity/modules', (request, response, next) =>
    request.method === 'GET'
      ? staffOrAdmin(request, response, next)
      : adminOnly(request, response, next));
  app.use('/api/identity/group-menu-rights', staffOrAdmin);
  app.use('/api/identity/internal', (_request, response) => {
    response.status(404).json({ success: false, message: 'Route not found', code: 'NOT_FOUND' });
  });
  app.use('/api/staff/internal', (_request, response) => {
    response.status(404).json({ success: false, message: 'Route not found', code: 'NOT_FOUND' });
  });
  app.use('/api/staff', staffOrAdmin);
  app.use('/api/catalog', (request, response, next) => {
    const path = request.path.startsWith('/api/catalog')
      ? request.path.slice('/api/catalog'.length) || '/'
      : request.path;
    if (path === '/tax-settings' || path.startsWith('/tax-settings/')) {
      return staffOrAdmin(request, response, next);
    }
    return ['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)
      ? staffOrAdmin(request, response, next)
      : next();
  });
  app.use('/api/payment', (request, response, next) => {
    const path = request.path.startsWith('/api/payment')
      ? request.path.slice('/api/payment'.length) || '/'
      : request.path;
    if (path.startsWith('/webhooks/')) return next();
    if (request.method === 'POST' && (path === '/orders' || /^\/orders\/[^/]+\/(simulate|confirm)$/.test(path) || /^\/reschedule-orders\/[^/]+\/simulate$/.test(path))) {
      return next();
    }
    if (request.method === 'GET' && path.startsWith('/payments/by-booking/')) return next();
    return staffOrAdmin(request, response, next);
  });
  app.use('/api/notification', staffOrAdmin);
  app.use('/api/booking', (request, response, next) => {
    const path = request.path.startsWith('/api/booking')
      ? request.path.slice('/api/booking'.length) || '/'
      : request.path;
    if (request.method === 'POST' && /^\/party-holds\/[^/]+\/staff-claim$/.test(path)) {
      return staffOrAdmin(request, response, next);
    }
    return next();
  });
  app.use('/api/inventory', (request, response, next) => {
    const path = request.path.startsWith('/api/inventory') ? request.path : `/api/inventory${request.path}`;
    return isPublicInventoryRead(request.method, path) ? next() : staffOrAdmin(request, response, next);
  });
  app.use('/api/analytics', staffOrAdmin);
  app.use('/api/loyalty/internal', (_request, response) => {
    response.status(404).json({ success: false, message: 'Route not found', code: 'NOT_FOUND' });
  });
  app.use('/api/loyalty', (request, response, next) => {
    const path = request.path.startsWith('/api/loyalty')
      ? request.path.slice('/api/loyalty'.length) || '/'
      : request.path;
    if (path === '/rewards' || path.startsWith('/rewards/')) {
      return request.method === 'GET' ? next() : adminOnly(request, response, next);
    }
    const staffPath = /^\/(program|earn-rules|redeem-rules|tiers|customers|reports)(\/|$)/.test(path);
    if (!staffPath) return next();
    const adminWrite = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method);
    return adminWrite ? adminOnly(request, response, next) : staffOrAdmin(request, response, next);
  });

  for (const [name, configKey] of services) {
    const prefix = `/api/${name}`;
    app.use(prefix, createProxyMiddleware({
      target: config[configKey],
      changeOrigin: true,
      proxyTimeout: name === 'ai' ? 70_000 : 15_000,
      timeout: name === 'ai' ? 70_000 : 15_000,
      pathRewrite: (path) => {
        const servicePath = path.replace(new RegExp(`^${prefix}`), '') || '/';
        return `/v1${servicePath}`;
      },
      on: {
        error(error, _request, response) {
          if ('headersSent' in response && !response.headersSent) {
            response.writeHead(502, { 'Content-Type': 'application/json' });
          }
          if ('end' in response) {
            response.end(JSON.stringify({
              success: false,
              message: `${name} service is unavailable`,
              code: 'UPSTREAM_UNAVAILABLE',
            } satisfies ApiError));
          }
          console.error(`[proxy:${name}]`, error.message);
        },
      },
    }));
  }

  app.use((_request, response) => {
    response.status(404).json({ success: false, message: 'Route not found', code: 'NOT_FOUND' } satisfies ApiError);
  });

  const errorHandler: ErrorRequestHandler = (error, _request, response, _next) => {
    console.error('[gateway]', error);
    if (!response.headersSent) {
      response.status(500).json({
        success: false,
        message: 'Internal gateway error',
        code: 'INTERNAL_ERROR',
      } satisfies ApiError);
    }
  };
  app.use(errorHandler);
  return app;
}
