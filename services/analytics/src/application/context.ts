import { Router } from 'express';
import { eventEnvelopeSchema, eventTypes, inventoryEventPayloadSchema } from '@arcade/contracts';
import { requireAnyRole } from '@arcade/service-auth';
import { Postgres } from '../adapters/postgres';
import { applyInventoryReserved } from '../projection/apply';
import { utcDay } from '../projection/keys';
import type { MemoryProjectionStore } from '../projection/memory-store';
import { RevenueQueryError } from '../domain/revenue';
import { loadBookingRecords, loadOverview } from './overview';
import { loadRevenueReport, loadRevenueTransactions, type RevenueSources } from './revenue';

export async function handleEvent(
  db: Postgres,
  event: unknown,
  projection?: MemoryProjectionStore | null,
  venueId = 'arcade',
): Promise<void> {
  const parsed = eventEnvelopeSchema.parse(event);
  const inserted = await db.transaction(async (client) => {
    if ((await client.query('SELECT 1 FROM processed_events WHERE event_id=$1', [parsed.eventId])).rowCount) {
      return false;
    }
    await client.query(
      `INSERT INTO event_facts(event_id,event_type,occurred_at,payload) VALUES($1,$2,$3,$4)`,
      [parsed.eventId, parsed.eventType, parsed.occurredAt, parsed.payload],
    );
    await client.query('INSERT INTO processed_events(event_id) VALUES($1)', [parsed.eventId]);
    const points = loyaltyPoints(parsed.eventType, parsed.payload);
    if (points > 0) {
      const day = String(parsed.occurredAt).slice(0, 10);
      await client.query(
        `INSERT INTO loyalty_daily(day, metric, points) VALUES($1,$2,$3)
         ON CONFLICT (day, metric) DO UPDATE SET points = loyalty_daily.points + EXCLUDED.points`,
        [day, parsed.eventType, points],
      );
    }
    return true;
  });
  if (inserted && projection) applyInventoryReserved(projection, parsed, venueId);
}

function loyaltyPoints(eventType: string, payload: unknown) {
  if (eventType === eventTypes.loyaltyTierChanged) return 1;
  if (!eventType.startsWith('arcade.loyalty.')) return 0;
  const points = (payload as { points?: unknown } | null)?.points;
  return typeof points === 'number' && points > 0 ? points : 0;
}

export function analyticsRoutes(
  db: Postgres,
  projection?: MemoryProjectionStore | null,
  venueId = 'arcade',
  revenue?: RevenueSources,
): Router {
  const router = Router();
  router.get('/overview', requireAnyRole('ADMIN', 'STAFF'), async (req, res) => {
    if (!revenue) {
      res.status(503).json({ success: false, message: 'Revenue sources are unavailable', code: 'REVENUE_UNAVAILABLE' });
      return;
    }
    try {
      const data = await loadOverview(revenue, req.query as Record<string, unknown>);
      res.json({ success: true, data });
    } catch (error) {
      if (error instanceof RevenueQueryError) {
        res.status(400).json({ success: false, message: error.message, code: 'VALIDATION_ERROR' });
        return;
      }
      res.status(503).json({ success: false, message: 'Analytics sources are unavailable', code: 'REVENUE_UNAVAILABLE' });
    }
  });
  router.get('/bookings/records', requireAnyRole('ADMIN', 'STAFF'), async (req, res) => {
    if (!revenue) {
      res.status(503).json({ success: false, message: 'Revenue sources are unavailable', code: 'REVENUE_UNAVAILABLE' });
      return;
    }
    try {
      const data = await loadBookingRecords(revenue, req.query as Record<string, unknown>);
      res.json({ success: true, data });
    } catch (error) {
      if (error instanceof RevenueQueryError) {
        res.status(400).json({ success: false, message: error.message, code: 'VALIDATION_ERROR' });
        return;
      }
      res.status(503).json({ success: false, message: 'Analytics sources are unavailable', code: 'REVENUE_UNAVAILABLE' });
    }
  });
  router.get('/revenue/transactions', requireAnyRole('ADMIN', 'STAFF'), async (req, res) => {
    if (!revenue) {
      res.status(503).json({ success: false, message: 'Revenue sources are unavailable', code: 'REVENUE_UNAVAILABLE' });
      return;
    }
    try {
      const data = await loadRevenueTransactions(revenue, req.query as Record<string, unknown>);
      res.json({ success: true, data });
    } catch (error) {
      if (error instanceof RevenueQueryError) {
        res.status(400).json({ success: false, message: error.message, code: 'VALIDATION_ERROR' });
        return;
      }
      res.status(503).json({ success: false, message: 'Revenue sources are unavailable', code: 'REVENUE_UNAVAILABLE' });
    }
  });
  router.get('/revenue', requireAnyRole('ADMIN', 'STAFF'), async (req, res) => {
    if (!revenue) {
      res.status(503).json({ success: false, message: 'Revenue sources are unavailable', code: 'REVENUE_UNAVAILABLE' });
      return;
    }
    try {
      const data = await loadRevenueReport(revenue, req.query as Record<string, unknown>);
      res.json({ success: true, data });
    } catch (error) {
      if (error instanceof RevenueQueryError) {
        res.status(400).json({ success: false, message: error.message, code: 'VALIDATION_ERROR' });
        return;
      }
      res.status(503).json({ success: false, message: 'Revenue sources are unavailable', code: 'REVENUE_UNAVAILABLE' });
    }
  });
  router.get('/loyalty', requireAnyRole('ADMIN', 'STAFF'), async (_req, res) => {
    res.json({
      success: true,
      data: (await db.query('SELECT day, metric, points FROM loyalty_daily ORDER BY day DESC, metric LIMIT 100')).rows,
    });
  });
  router.get('/facts', requireAnyRole('ADMIN', 'STAFF'), async (_req, res) => {
    res.json({
      success: true,
      data: (await db.query('SELECT * FROM event_facts ORDER BY created_at DESC LIMIT 100')).rows,
    });
  });
  router.get('/utilization', requireAnyRole('ADMIN', 'STAFF'), async (req, res) => {
    const day = typeof req.query.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.day)
      ? req.query.day
      : utcDay(new Date().toISOString());
    const venue = projection?.venueDay(venueId, day);
    const machines = (projection?.machinesForDay(day) ?? []).map((item) => ({
      machineId: item.pk.slice('MACHINE#'.length),
      minutes: item.minutes,
      bookingCount: item.bookingCount,
    }));
    res.json({
      success: true,
      data: {
        sourceOfTruth: 'postgresql',
        projection: projection ? 'memory-dynamo-keys' : 'off',
        venueId,
        day,
        venueMinutes: venue?.minutes ?? 0,
        bookingCount: venue?.bookingCount ?? 0,
        machines,
        freshness: venue?.lastOccurredAt ?? null,
      },
    });
  });
  router.post('/utilization/rebuild', requireAnyRole('ADMIN'), async (_req, res) => {
    if (!projection) {
      res.status(409).json({ success: false, message: 'Projection is off', code: 'PROJECTION_OFF' });
      return;
    }
    projection.reset();
    const rows = await db.query<{ occurred_at: string; payload: unknown }>(
      'SELECT occurred_at, payload FROM event_facts WHERE event_type=$1 ORDER BY occurred_at ASC',
      [eventTypes.inventoryReserved],
    );
    for (const row of rows.rows) {
      applyInventoryReserved(projection, {
        eventId: '00000000-0000-4000-8000-000000000000',
        eventType: eventTypes.inventoryReserved,
        version: 1,
        occurredAt: new Date(row.occurred_at).toISOString(),
        correlationId: '00000000-0000-4000-8000-000000000001',
        producer: 'rebuild',
        payload: inventoryEventPayloadSchema.parse(row.payload),
      }, venueId);
    }
    res.json({ success: true, data: { replayed: rows.rowCount ?? 0 } });
  });
  return router;
}
