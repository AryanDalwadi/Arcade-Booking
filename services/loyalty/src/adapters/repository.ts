import type { Postgres } from './postgres';
import { LoyaltyBook } from '../domain/engine';
import { calendarDate } from '../domain/calc';
import type { Account, Adjustment, Allocation, EarnRule, Entry, EntryType, Lot, Program, RedeemRule, Redemption, Reward, Tier, TierChange } from '../domain/types';

type Queryable = {
  query: (sql: string, values?: readonly unknown[]) => Promise<{ rows: unknown[] }>;
};

async function rows<T>(db: Queryable, sql: string, values: readonly unknown[] = []) {
  const result = await db.query(sql, [...values]);
  return result.rows as T[];
}

export async function loadBook(db: Queryable) {
  const book = new LoyaltyBook();
  const program = (await rows<Record<string, unknown>>(db, 'SELECT * FROM loyalty_programs LIMIT 1'))[0];
  if (program) book.program = mapProgram(program);
  const rules = await rows<Record<string, unknown>>(db, 'SELECT * FROM loyalty_earn_rules ORDER BY priority DESC');
  if (rules.length) book.earnRules = rules.map(mapEarn);
  const redeem = (await rows<Record<string, unknown>>(db, 'SELECT * FROM loyalty_redeem_rules LIMIT 1'))[0];
  if (redeem) book.redeemRule = mapRedeem(redeem);
  const tiers = await rows<Record<string, unknown>>(db, 'SELECT * FROM loyalty_tiers ORDER BY rank');
  if (tiers.length) book.tiers = tiers.map(mapTier);
  const rewards = await rows<Record<string, unknown>>(db, 'SELECT * FROM loyalty_rewards');
  if (rewards.length) book.rewards = rewards.map(mapReward);
  for (const row of await rows<Record<string, unknown>>(db, 'SELECT * FROM loyalty_accounts')) book.accounts.set(String(row.user_id), mapAccount(row));
  book.entries = (await rows<Record<string, unknown>>(db, 'SELECT * FROM loyalty_entries ORDER BY created_at')).map(mapEntry);
  book.lots = (await rows<Record<string, unknown>>(db, 'SELECT * FROM loyalty_lots')).map(mapLot);
  book.allocations = (await rows<Record<string, unknown>>(db, 'SELECT * FROM loyalty_allocations')).map(mapAllocation);
  book.redemptions = (await rows<Record<string, unknown>>(db, 'SELECT * FROM loyalty_redemptions')).map(mapRedemption);
  book.adjustments = (await rows<Record<string, unknown>>(db, 'SELECT * FROM loyalty_adjustments')).map(mapAdjustment);
  book.tierChanges = (await rows<Record<string, unknown>>(db, 'SELECT * FROM loyalty_tier_history')).map(mapTierChange);
  return book;
}

export async function saveBook(db: Queryable, book: LoyaltyBook) {
  const program = book.program;
  await db.query(
    `INSERT INTO loyalty_programs (
       id, active, currency, points_expire_days, tier_window, tier_window_days, tier_grace_days,
       credit_timing, earn_on, allow_with_coupons, allow_negative_adjustments, redemption_daily_threshold
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     ON CONFLICT (id) DO UPDATE SET
       active=EXCLUDED.active, currency=EXCLUDED.currency, points_expire_days=EXCLUDED.points_expire_days,
       tier_window=EXCLUDED.tier_window, tier_window_days=EXCLUDED.tier_window_days, tier_grace_days=EXCLUDED.tier_grace_days,
       credit_timing=EXCLUDED.credit_timing, earn_on=EXCLUDED.earn_on, allow_with_coupons=EXCLUDED.allow_with_coupons,
       allow_negative_adjustments=EXCLUDED.allow_negative_adjustments, redemption_daily_threshold=EXCLUDED.redemption_daily_threshold`,
    [program.id, program.active, program.currency, program.pointsExpireDays, program.tierWindow, program.tierWindowDays, program.tierGraceDays, program.creditTiming, program.earnOn, program.allowWithCoupons, program.allowNegativeAdjustments, program.redemptionDailyThreshold],
  );
  for (const rule of book.earnRules) {
    await db.query(
      `INSERT INTO loyalty_earn_rules (id, name, active, venue_id, package_code, booking_kind, include_addons, earn_spend_cents, earn_points, priority)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, active=EXCLUDED.active, venue_id=EXCLUDED.venue_id, package_code=EXCLUDED.package_code,
         booking_kind=EXCLUDED.booking_kind, include_addons=EXCLUDED.include_addons, earn_spend_cents=EXCLUDED.earn_spend_cents,
         earn_points=EXCLUDED.earn_points, priority=EXCLUDED.priority`,
      [rule.id, rule.name, rule.active, rule.venueId, rule.packageCode, rule.bookingKind, rule.includeAddons, rule.earnSpendCents, rule.earnPoints, rule.priority],
    );
  }
  const redeem = book.redeemRule;
  await db.query(
    `INSERT INTO loyalty_redeem_rules (id, active, points, discount_cents, min_points, max_points, max_percent, eligible_package_codes, eligible_addon_ids)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT (id) DO UPDATE SET active=EXCLUDED.active, points=EXCLUDED.points, discount_cents=EXCLUDED.discount_cents,
       min_points=EXCLUDED.min_points, max_points=EXCLUDED.max_points, max_percent=EXCLUDED.max_percent,
       eligible_package_codes=EXCLUDED.eligible_package_codes, eligible_addon_ids=EXCLUDED.eligible_addon_ids`,
    [redeem.id, redeem.active, redeem.points, redeem.discountCents, redeem.minPoints, redeem.maxPoints, redeem.maxPercent, redeem.eligiblePackageCodes, redeem.eligibleAddonIds],
  );
  for (const tier of book.tiers) {
    await db.query(
      `INSERT INTO loyalty_tiers (id, code, name, rank, min_spend_cents, min_bookings, multiplier_bps, benefits, active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (id) DO UPDATE SET code=EXCLUDED.code, name=EXCLUDED.name, rank=EXCLUDED.rank, min_spend_cents=EXCLUDED.min_spend_cents,
         min_bookings=EXCLUDED.min_bookings, multiplier_bps=EXCLUDED.multiplier_bps, benefits=EXCLUDED.benefits, active=EXCLUDED.active`,
      [tier.id, tier.code, tier.name, tier.rank, tier.minSpendCents, tier.minBookings, tier.multiplierBps, tier.benefits, tier.active],
    );
  }
  for (const reward of book.rewards) {
    await db.query(
      `INSERT INTO loyalty_rewards (id, code, name, tier_code, trigger, points_bonus, active)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, tier_code=EXCLUDED.tier_code, trigger=EXCLUDED.trigger, points_bonus=EXCLUDED.points_bonus, active=EXCLUDED.active`,
      [reward.id, reward.code, reward.name, reward.tierCode, reward.trigger, reward.pointsBonus, reward.active],
    );
  }
  for (const account of book.accounts.values()) {
    await db.query(
      `INSERT INTO loyalty_accounts (user_id, available_points, pending_points, lifetime_earned, lifetime_redeemed, tier_id, tier_expires_at, birth_date, customer_email)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (user_id) DO UPDATE SET available_points=EXCLUDED.available_points, pending_points=EXCLUDED.pending_points,
         lifetime_earned=EXCLUDED.lifetime_earned, lifetime_redeemed=EXCLUDED.lifetime_redeemed, tier_id=EXCLUDED.tier_id,
         tier_expires_at=EXCLUDED.tier_expires_at, birth_date=EXCLUDED.birth_date, customer_email=EXCLUDED.customer_email`,
      [account.userId, account.availablePoints, account.pendingPoints, account.lifetimeEarned, account.lifetimeRedeemed, account.tierId, account.tierExpiresAt, account.birthDate, account.customerEmail],
    );
  }
  for (const entry of book.entries) {
    await db.query(
      `INSERT INTO loyalty_entries (
         id, user_id, type, points, idempotency_key, booking_id, payment_id, refund_id, eligible_cents,
         reverses_entry_id, expires_at, actor_id, reason, unrecovered_points, created_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       ON CONFLICT (idempotency_key) DO UPDATE SET booking_id=EXCLUDED.booking_id, unrecovered_points=EXCLUDED.unrecovered_points`,
      [entry.id, entry.userId, entry.type, entry.points, entry.idempotencyKey, entry.bookingId, entry.paymentId, entry.refundId, entry.eligibleCents, entry.reversesEntryId, entry.expiresAt, entry.actorId, entry.reason, entry.unrecoveredPoints, entry.createdAt],
    );
  }
  for (const lot of book.lots) {
    await db.query(
      `INSERT INTO loyalty_lots (id, entry_id, user_id, points_remaining, expires_at) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (id) DO UPDATE SET points_remaining=EXCLUDED.points_remaining`,
      [lot.id, lot.entryId, lot.userId, lot.pointsRemaining, lot.expiresAt],
    );
  }
  for (const allocation of book.allocations) {
    await db.query(
      `INSERT INTO loyalty_allocations (id, lot_id, entry_id, points) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO NOTHING`,
      [allocation.id, allocation.lotId, allocation.entryId, allocation.points],
    );
  }
  for (const redemption of book.redemptions) {
    await db.query(
      `INSERT INTO loyalty_redemptions (
         id, user_id, hold_id, booking_id, points, discount_cents, status, hold_expires_at, idempotency_key, gross_cents, cash_cents
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (id) DO UPDATE SET booking_id=EXCLUDED.booking_id, status=EXCLUDED.status`,
      [redemption.id, redemption.userId, redemption.holdId, redemption.bookingId, redemption.points, redemption.discountCents, redemption.status, redemption.holdExpiresAt, redemption.idempotencyKey, redemption.grossCents, redemption.cashCents],
    );
  }
  for (const adjustment of book.adjustments) {
    await db.query(
      `INSERT INTO loyalty_adjustments (id, user_id, entry_id, actor_id, points_delta, reason, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (id) DO NOTHING`,
      [adjustment.id, adjustment.userId, adjustment.entryId, adjustment.actorId, adjustment.pointsDelta, adjustment.reason, adjustment.createdAt],
    );
  }
  for (const change of book.tierChanges) {
    await db.query(
      `INSERT INTO loyalty_tier_history (id, user_id, from_tier, to_tier, reason, created_at)
       VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (id) DO NOTHING`,
      [change.id, change.userId, change.fromTier, change.toTier, change.reason, change.createdAt],
    );
  }
  for (const event of book.events) {
    const envelope = event as { eventId?: string; eventType?: string };
    if (!envelope.eventId || !envelope.eventType) continue;
    await db.query(
      `INSERT INTO outbox (event_id, topic, payload) VALUES ($1,$2,$3) ON CONFLICT (event_id) DO NOTHING`,
      [envelope.eventId, envelope.eventType, event],
    );
  }
  book.events = [];
}

let chain: Promise<unknown> = Promise.resolve();

export async function withBook<T>(db: Postgres, work: (book: LoyaltyBook) => Promise<T> | T) {
  const run = chain.catch(() => undefined).then(async () => db.transaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', ['loyalty']);
    const queryable: Queryable = {
      query: (sql, values) => client.query(sql, values ? [...values] : []),
    };
    const book = await loadBook(queryable);
    const result = await work(book);
    await saveBook(queryable, book);
    return result;
  }));
  chain = run.then(() => undefined, () => undefined);
  return run;
}

function mapProgram(row: Record<string, unknown>): Program {
  return {
    id: String(row.id),
    active: Boolean(row.active),
    currency: String(row.currency).trim(),
    pointsExpireDays: Number(row.points_expire_days),
    tierWindow: row.tier_window as Program['tierWindow'],
    tierWindowDays: Number(row.tier_window_days),
    tierGraceDays: Number(row.tier_grace_days),
    creditTiming: row.credit_timing as Program['creditTiming'],
    earnOn: row.earn_on as Program['earnOn'],
    allowWithCoupons: Boolean(row.allow_with_coupons),
    allowNegativeAdjustments: Boolean(row.allow_negative_adjustments),
    redemptionDailyThreshold: Number(row.redemption_daily_threshold),
  };
}
function mapEarn(row: Record<string, unknown>): EarnRule {
  return {
    id: String(row.id), name: String(row.name), active: Boolean(row.active),
    venueId: row.venue_id ? String(row.venue_id) : null,
    packageCode: row.package_code ? String(row.package_code) : null,
    bookingKind: row.booking_kind as EarnRule['bookingKind'],
    includeAddons: Boolean(row.include_addons),
    earnSpendCents: Number(row.earn_spend_cents),
    earnPoints: Number(row.earn_points),
    priority: Number(row.priority),
  };
}
function mapRedeem(row: Record<string, unknown>): RedeemRule {
  return {
    id: String(row.id), active: Boolean(row.active), points: Number(row.points), discountCents: Number(row.discount_cents),
    minPoints: Number(row.min_points), maxPoints: row.max_points == null ? null : Number(row.max_points), maxPercent: Number(row.max_percent),
    eligiblePackageCodes: (row.eligible_package_codes as string[]) ?? [],
    eligibleAddonIds: (row.eligible_addon_ids as string[]) ?? [],
  };
}
function mapTier(row: Record<string, unknown>): Tier {
  return {
    id: String(row.id), code: String(row.code), name: String(row.name), rank: Number(row.rank),
    minSpendCents: Number(row.min_spend_cents), minBookings: Number(row.min_bookings), multiplierBps: Number(row.multiplier_bps),
    benefits: (row.benefits as string[]) ?? [], active: Boolean(row.active),
  };
}
function mapReward(row: Record<string, unknown>): Reward {
  return {
    id: String(row.id), code: String(row.code), name: String(row.name),
    tierCode: row.tier_code ? String(row.tier_code) : null,
    trigger: row.trigger as Reward['trigger'], pointsBonus: Number(row.points_bonus), active: Boolean(row.active),
  };
}
function mapAccount(row: Record<string, unknown>): Account {
  return {
    userId: String(row.user_id),
    availablePoints: Number(row.available_points),
    pendingPoints: Number(row.pending_points),
    lifetimeEarned: Number(row.lifetime_earned),
    lifetimeRedeemed: Number(row.lifetime_redeemed),
    tierId: row.tier_id ? String(row.tier_id) : null,
    tierExpiresAt: row.tier_expires_at ? new Date(String(row.tier_expires_at)).toISOString() : null,
    birthDate: calendarDate(row.birth_date),
    customerEmail: row.customer_email ? String(row.customer_email) : null,
  };
}
function mapEntry(row: Record<string, unknown>): Entry {
  return {
    id: String(row.id), userId: String(row.user_id), type: row.type as EntryType, points: Number(row.points),
    idempotencyKey: String(row.idempotency_key), bookingId: row.booking_id ? String(row.booking_id) : null,
    paymentId: row.payment_id ? String(row.payment_id) : null, refundId: row.refund_id ? String(row.refund_id) : null,
    eligibleCents: Number(row.eligible_cents), reversesEntryId: row.reverses_entry_id ? String(row.reverses_entry_id) : null,
    expiresAt: row.expires_at ? new Date(String(row.expires_at)).toISOString() : null,
    actorId: row.actor_id ? String(row.actor_id) : null, reason: row.reason ? String(row.reason) : null,
    unrecoveredPoints: Number(row.unrecovered_points), createdAt: new Date(String(row.created_at)).toISOString(),
  };
}
function mapLot(row: Record<string, unknown>): Lot {
  return { id: String(row.id), entryId: String(row.entry_id), userId: String(row.user_id), pointsRemaining: Number(row.points_remaining), expiresAt: new Date(String(row.expires_at)).toISOString() };
}
function mapAllocation(row: Record<string, unknown>): Allocation {
  return { id: String(row.id), lotId: String(row.lot_id), entryId: String(row.entry_id), points: Number(row.points) };
}
function mapRedemption(row: Record<string, unknown>): Redemption {
  return {
    id: String(row.id), userId: String(row.user_id), holdId: row.hold_id ? String(row.hold_id) : null,
    bookingId: row.booking_id ? String(row.booking_id) : null, points: Number(row.points), discountCents: Number(row.discount_cents),
    status: row.status as Redemption['status'], holdExpiresAt: new Date(String(row.hold_expires_at)).toISOString(),
    idempotencyKey: String(row.idempotency_key), grossCents: Number(row.gross_cents), cashCents: Number(row.cash_cents),
  };
}
function mapAdjustment(row: Record<string, unknown>): Adjustment {
  return { id: String(row.id), userId: String(row.user_id), entryId: String(row.entry_id), actorId: row.actor_id ? String(row.actor_id) : null, pointsDelta: Number(row.points_delta), reason: String(row.reason), createdAt: new Date(String(row.created_at)).toISOString() };
}
function mapTierChange(row: Record<string, unknown>): TierChange {
  return { id: String(row.id), userId: String(row.user_id), fromTier: row.from_tier ? String(row.from_tier) : null, toTier: String(row.to_tier), reason: String(row.reason), createdAt: new Date(String(row.created_at)).toISOString() };
}
