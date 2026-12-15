import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import {
  loyaltyAdjustmentSchema,
  loyaltyPreviewSchema,
  saveLoyaltyEarnRuleSchema,
  saveLoyaltyRedeemRuleSchema,
  saveLoyaltyTierSchema,
  updateLoyaltyProgramSchema,
} from '@arcade/contracts';
import { readAuthContext, requireAnyRole, requireAuth } from '@arcade/service-auth';
import { z } from 'zod';
import { withBook } from '../adapters/repository';
import type { Postgres } from '../adapters/postgres';
import {
  adjust,
  adjustEarn,
  attachRedemption,
  award,
  captureRedemption,
  dashboard,
  evaluateTiers,
  expireLots,
  grantBirthdays,
  history,
  placeHold,
  preview,
  releasePending,
  releaseRedemption,
  report,
  reverseRefund,
  LoyaltyError,
} from '../domain/engine';

const spendSchema = loyaltyPreviewSchema.extend({
  userId: z.uuid(),
  holdId: z.uuid().optional(),
  holdExpiresAt: z.iso.datetime().optional(),
});

export function loyaltyRoutes(db: Postgres) {
  const router = Router();

  router.get('/me', requireAuth, async (req, res) => {
    const auth = readAuthContext(req)!;
    res.json({ success: true, data: await withBook(db, (book) => dashboard(book, auth.subject)) });
  });
  router.patch('/me', requireAuth, async (req, res) => {
    const auth = readAuthContext(req)!;
    const birthDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().parse(req.body?.birthDate ?? null);
    const data = await withBook(db, (book) => {
      book.account(auth.subject).birthDate = birthDate;
      return dashboard(book, auth.subject);
    });
    res.json({ success: true, data });
  });
  router.get('/me/history', requireAuth, async (req, res) => {
    const auth = readAuthContext(req)!;
    res.json({ success: true, data: await withBook(db, (book) => history(book, auth.subject)) });
  });
  router.get('/rewards', requireAuth, async (req, res) => {
    const auth = readAuthContext(req)!;
    const data = await withBook(db, (book) => {
      if (auth.roles.has('ADMIN') || auth.roles.has('STAFF')) return book.rewards;
      const tier = book.tiers.find((item) => item.id === book.account(auth.subject).tierId);
      return book.rewards.filter((reward) => reward.active && (reward.tierCode === null || reward.tierCode === tier?.code));
    });
    res.json({ success: true, data });
  });
  router.post('/preview', requireAuth, async (req, res) => {
    const auth = readAuthContext(req)!;
    const input = loyaltyPreviewSchema.parse(req.body);
    const data = await withBook(db, (book) => preview(book, auth.subject, input));
    res.json({ success: true, data });
  });

  router.get('/program', requireAnyRole('ADMIN', 'STAFF'), async (_req, res) => {
    res.json({ success: true, data: await withBook(db, (book) => book.program) });
  });
  router.put('/program', requireAnyRole('ADMIN'), async (req, res) => {
    const input = updateLoyaltyProgramSchema.parse(req.body);
    const data = await withBook(db, (book) => {
      book.program = { ...book.program, ...input };
      return book.program;
    });
    res.json({ success: true, data });
  });
  router.get('/earn-rules', requireAnyRole('ADMIN', 'STAFF'), async (_req, res) => {
    res.json({ success: true, data: await withBook(db, (book) => book.earnRules) });
  });
  router.post('/earn-rules', requireAnyRole('ADMIN'), async (req, res) => {
    const input = saveLoyaltyEarnRuleSchema.parse(req.body);
    const data = await withBook(db, (book) => {
      const rule = { ...input, id: randomUUID() };
      book.earnRules.push(rule);
      return rule;
    });
    res.status(201).json({ success: true, data });
  });
  router.patch('/earn-rules/:id', requireAnyRole('ADMIN'), async (req, res) => {
    const input = saveLoyaltyEarnRuleSchema.parse(req.body);
    const data = await withBook(db, (book) => {
      const rule = book.earnRules.find((item) => item.id === req.params.id);
      if (!rule) throw new LoyaltyError(404, 'RULE_NOT_FOUND', 'Earn rule was not found');
      Object.assign(rule, input);
      return rule;
    });
    res.json({ success: true, data });
  });
  router.get('/redeem-rules', requireAnyRole('ADMIN', 'STAFF'), async (_req, res) => {
    res.json({ success: true, data: await withBook(db, (book) => book.redeemRule) });
  });
  router.put('/redeem-rules', requireAnyRole('ADMIN'), async (req, res) => {
    const input = saveLoyaltyRedeemRuleSchema.parse(req.body);
    const data = await withBook(db, (book) => {
      book.redeemRule = { ...book.redeemRule, ...input };
      return book.redeemRule;
    });
    res.json({ success: true, data });
  });
  router.get('/tiers', requireAnyRole('ADMIN', 'STAFF'), async (_req, res) => {
    res.json({ success: true, data: await withBook(db, (book) => book.tiers) });
  });
  router.post('/tiers', requireAnyRole('ADMIN'), async (req, res) => {
    const input = saveLoyaltyTierSchema.parse(req.body);
    const data = await withBook(db, (book) => {
      const tier = { ...input, id: randomUUID() };
      book.tiers.push(tier);
      return tier;
    });
    res.status(201).json({ success: true, data });
  });
  router.patch('/tiers/:id', requireAnyRole('ADMIN'), async (req, res) => {
    const input = saveLoyaltyTierSchema.parse(req.body);
    const data = await withBook(db, (book) => {
      const tier = book.tiers.find((item) => item.id === req.params.id);
      if (!tier) throw new LoyaltyError(404, 'TIER_NOT_FOUND', 'Tier was not found');
      Object.assign(tier, input);
      return tier;
    });
    res.json({ success: true, data });
  });
  router.post('/rewards', requireAnyRole('ADMIN'), async (req, res) => {
    const input = z.object({
      code: z.string().trim().min(1),
      name: z.string().trim().min(1),
      tierCode: z.string().nullable(),
      trigger: z.enum(['BIRTHDAY', 'TIER']),
      pointsBonus: z.number().int().nonnegative(),
      active: z.boolean(),
    }).parse(req.body);
    const data = await withBook(db, (book) => {
      const reward = { ...input, id: randomUUID() };
      book.rewards.push(reward);
      return reward;
    });
    res.status(201).json({ success: true, data });
  });
  router.patch('/rewards/:id', requireAnyRole('ADMIN'), async (req, res) => {
    const input = z.object({
      code: z.string().trim().min(1),
      name: z.string().trim().min(1),
      tierCode: z.string().nullable(),
      trigger: z.enum(['BIRTHDAY', 'TIER']),
      pointsBonus: z.number().int().nonnegative(),
      active: z.boolean(),
    }).parse(req.body);
    const data = await withBook(db, (book) => {
      const reward = book.rewards.find((item) => item.id === req.params.id);
      if (!reward) throw new LoyaltyError(404, 'REWARD_NOT_FOUND', 'Reward was not found');
      Object.assign(reward, input);
      return reward;
    });
    res.json({ success: true, data });
  });
  router.get('/customers/:userId', requireAnyRole('ADMIN', 'STAFF'), async (req, res) => {
    const userId = z.uuid().parse(req.params.userId);
    const data = await withBook(db, (book) => ({ dashboard: dashboard(book, userId), history: history(book, userId) }));
    res.json({ success: true, data });
  });
  router.get('/customers/:userId/history', requireAnyRole('ADMIN', 'STAFF'), async (req, res) => {
    const userId = z.uuid().parse(req.params.userId);
    res.json({ success: true, data: await withBook(db, (book) => history(book, userId)) });
  });
  router.post('/customers/:userId/adjustments', requireAnyRole('ADMIN'), async (req, res) => {
    const auth = readAuthContext(req)!;
    const userId = z.uuid().parse(req.params.userId);
    const input = loyaltyAdjustmentSchema.parse(req.body);
    const data = await withBook(db, (book) => adjust(book, userId, auth.subject, input.points, input.reason));
    res.status(201).json({ success: true, data });
  });
  router.get('/reports', requireAnyRole('ADMIN', 'STAFF'), async (_req, res) => {
    res.json({ success: true, data: await withBook(db, (book) => report(book)) });
  });

  router.get('/internal/customers/:userId', async (req, res) => {
    const userId = z.uuid().parse(req.params.userId);
    const data = await withBook(db, (book) => {
      const account = book.accounts.get(userId) ?? null;
      const tier = account?.tierId ? book.tiers.find((item) => item.id === account.tierId) ?? null : null;
      return { tierCode: tier?.code ?? null, birthDate: account?.birthDate ?? null };
    });
    res.json({ success: true, data });
  });
  router.post('/internal/preview', async (req, res) => {
    const input = spendSchema.parse(req.body);
    res.json({ success: true, data: await withBook(db, (book) => preview(book, input.userId, input)) });
  });
  router.post('/internal/redemptions', async (req, res) => {
    const input = spendSchema.extend({ holdId: z.uuid(), holdExpiresAt: z.iso.datetime() }).parse(req.body);
    const data = await withBook(db, (book) => placeHold(book, input.userId, { ...input, holdId: input.holdId, holdExpiresAt: input.holdExpiresAt }));
    res.status(201).json({ success: true, data });
  });
  router.post('/internal/redemptions/:id/release', async (req, res) => {
    const data = await withBook(db, (book) => releaseRedemption(book, z.uuid().parse(req.params.id)));
    res.json({ success: true, data });
  });
  router.post('/internal/redemptions/:id/attach', async (req, res) => {
    const body = z.object({ bookingId: z.uuid(), userId: z.uuid() }).parse(req.body);
    const data = await withBook(db, (book) => attachRedemption(book, z.uuid().parse(req.params.id), body.bookingId, body.userId));
    res.json({ success: true, data });
  });
  router.post('/internal/redemptions/:id/capture', async (req, res) => {
    const data = await withBook(db, (book) => captureRedemption(book, z.uuid().parse(req.params.id)));
    res.json({ success: true, data });
  });
  router.post('/internal/reschedule', async (req, res) => {
    const input = z.object({
      bookingId: z.uuid(),
      userId: z.uuid(),
      packageCents: z.number().int().nonnegative(),
      addonCents: z.number().int().nonnegative(),
      offerDiscountCents: z.number().int().nonnegative(),
      venueId: z.uuid().nullable().optional(),
      packageCode: z.string().nullable().optional(),
      bookingKind: z.enum(['PARTY', 'MACHINE']),
      releaseRedemptionId: z.uuid().optional(),
      customerEmail: z.email().optional(),
      startAt: z.iso.datetime().optional(),
      durationMinutes: z.number().int().positive().max(480).optional(),
      guestCount: z.number().int().nonnegative().max(500).optional(),
      amountCents: z.number().int().nonnegative().optional(),
      currency: z.string().length(3).optional(),
    }).parse(req.body);
    const data = await withBook(db, (book) => {
      let released = false;
      if (input.releaseRedemptionId) {
        releaseRedemption(book, input.releaseRedemptionId, new Date(), true);
        released = true;
      }
      const earn = adjustEarn(book, input);
      return { released, earnPoints: earn?.points ?? 0 };
    });
    res.json({ success: true, data });
  });
  return router;
}

export async function handleLoyaltyEvent(db: Postgres, event: unknown) {
  const envelope = event as { eventType?: string; payload?: Record<string, unknown> };
  const payload = envelope.payload ?? {};
  if (envelope.eventType === 'arcade.booking.confirmed.v1') {
    await withBook(db, (book) => {
      const redemptionId = typeof payload.loyaltyRedemptionId === 'string' ? payload.loyaltyRedemptionId : '';
      if (redemptionId) {
        try { captureRedemption(book, redemptionId); } catch (error) {
          if (!(error instanceof LoyaltyError)) throw error;
        }
      }
      award(book, {
        bookingId: String(payload.bookingId),
        userId: String(payload.userId),
        amountCents: Number(payload.amountCents),
        packageCents: Number(payload.packageCents),
        addonCents: Number(payload.addonCents),
        venueId: payload.venueId ? String(payload.venueId) : null,
        packageCode: payload.packageCode ? String(payload.packageCode) : null,
        bookingKind: payload.venueId ? 'PARTY' : 'MACHINE',
        loyaltyDiscountCents: Number(payload.loyaltyDiscountCents ?? 0),
        offerDiscountCents: Number(payload.offerDiscountCents ?? 0),
        customerEmail: typeof payload.customerEmail === 'string' ? payload.customerEmail : undefined,
        ...(typeof payload.startAt === 'string' ? { startAt: payload.startAt } : {}),
        ...(Number(payload.durationMinutes) > 0 ? { durationMinutes: Number(payload.durationMinutes) } : {}),
        ...(payload.guestCount != null && Number.isInteger(Number(payload.guestCount)) ? { guestCount: Number(payload.guestCount) } : {}),
        ...(typeof payload.currency === 'string' ? { currency: payload.currency } : {}),
      });
    });
    return;
  }
  if (envelope.eventType === 'arcade.booking.completed.v1') {
    await withBook(db, (book) => releasePending(book, String(payload.bookingId), String(payload.userId)));
    return;
  }
  if (envelope.eventType === 'arcade.booking.cancelled.v1' || envelope.eventType === 'arcade.booking.payment-failed.v1') {
    const redemptionId = typeof payload.loyaltyRedemptionId === 'string' ? payload.loyaltyRedemptionId : '';
    if (!redemptionId) return;
    await withBook(db, (book) => {
      try { releaseRedemption(book, redemptionId); } catch (error) {
        if (!(error instanceof LoyaltyError) || error.code !== 'REDEMPTION_CAPTURED') throw error;
      }
    });
    return;
  }
  if (envelope.eventType === 'arcade.payment.refunded.v1') {
    await withBook(db, (book) => reverseRefund(book, {
      refundId: String(payload.refundId),
      bookingId: String(payload.bookingId),
      amountCents: Number(payload.amountCents),
      cashPaidCents: Number(payload.cashPaidCents),
    }));
  }
}

export async function runLoyaltyMaintenance(db: Postgres) {
  await withBook(db, (book) => {
    const now = new Date();
    for (const userId of book.accounts.keys()) expireLots(book, userId, now);
    for (const redemption of book.redemptions) {
      if (redemption.status === 'HELD' && Date.parse(redemption.holdExpiresAt) <= now.getTime()) releaseRedemption(book, redemption.id, now);
    }
    grantBirthdays(book, now);
    evaluateTiers(book, now);
  });
}
