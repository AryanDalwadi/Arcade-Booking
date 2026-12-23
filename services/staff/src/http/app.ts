import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import { ZodError } from 'zod';

export class StaffError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

export function createHttpApp(deps: {
  dbReady: () => Promise<boolean>;
  dependencyReady: () => boolean;
  acceptingTraffic?: () => boolean;
  routes: Router;
}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '3mb' }));
  app.get('/health/live', (_req, res) => res.json({ status: 'ok', service: 'staff' }));
  app.get('/health/ready', async (_req, res) => {
    if (deps.acceptingTraffic && !deps.acceptingTraffic()) {
      return res.status(503).json({ status: 'not_ready', checks: { shuttingDown: true } });
    }
    const database = await deps.dbReady();
    const dependencies = deps.dependencyReady();
    res.status(database && dependencies ? 200 : 503).json({
      status: database && dependencies ? 'ready' : 'not_ready',
      checks: { database, dependencies },
    });
  });
  app.use('/v1', deps.routes);
  app.use((_req, res) => res.status(404).json({ success: false, message: 'Not found', code: 'NOT_FOUND' }));
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof StaffError) {
      return res.status(error.status).json({ success: false, message: error.message, code: error.code });
    }
    if (error instanceof ZodError) {
      return res.status(400).json({ success: false, message: 'Invalid request', code: 'VALIDATION_ERROR', details: error.issues });
    }
    console.error(error);
    return res.status(500).json({ success: false, message: 'Internal error', code: 'INTERNAL_ERROR' });
  });
  return app;
}
