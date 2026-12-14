CREATE TABLE IF NOT EXISTS loyalty_programs (
  id uuid PRIMARY KEY,
  active boolean NOT NULL,
  currency char(3) NOT NULL,
  points_expire_days integer NOT NULL CHECK (points_expire_days > 0),
  tier_window text NOT NULL CHECK (tier_window IN ('ROLLING_DAYS', 'CALENDAR_YEAR')),
  tier_window_days integer NOT NULL CHECK (tier_window_days > 0),
  tier_grace_days integer NOT NULL CHECK (tier_grace_days >= 0),
  credit_timing text NOT NULL CHECK (credit_timing IN ('ON_PAYMENT', 'ON_COMPLETION')),
  earn_on text NOT NULL CHECK (earn_on IN ('NET_PAID', 'GROSS')),
  allow_with_coupons boolean NOT NULL,
  allow_negative_adjustments boolean NOT NULL,
  redemption_daily_threshold integer NOT NULL CHECK (redemption_daily_threshold > 0)
);

CREATE TABLE IF NOT EXISTS loyalty_earn_rules (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  active boolean NOT NULL,
  venue_id uuid,
  package_code text,
  booking_kind text NOT NULL CHECK (booking_kind IN ('ANY', 'PARTY', 'MACHINE')),
  include_addons boolean NOT NULL,
  earn_spend_cents integer NOT NULL CHECK (earn_spend_cents > 0),
  earn_points integer NOT NULL CHECK (earn_points > 0),
  priority integer NOT NULL
);

CREATE TABLE IF NOT EXISTS loyalty_redeem_rules (
  id uuid PRIMARY KEY,
  active boolean NOT NULL,
  points integer NOT NULL CHECK (points > 0),
  discount_cents integer NOT NULL CHECK (discount_cents > 0),
  min_points integer NOT NULL CHECK (min_points > 0),
  max_points integer,
  max_percent integer NOT NULL CHECK (max_percent BETWEEN 1 AND 100),
  eligible_package_codes text[] NOT NULL DEFAULT '{}',
  eligible_addon_ids uuid[] NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS loyalty_tiers (
  id uuid PRIMARY KEY,
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  rank integer NOT NULL UNIQUE,
  min_spend_cents integer NOT NULL CHECK (min_spend_cents >= 0),
  min_bookings integer NOT NULL CHECK (min_bookings >= 0),
  multiplier_bps integer NOT NULL CHECK (multiplier_bps > 0),
  benefits text[] NOT NULL DEFAULT '{}',
  active boolean NOT NULL
);

CREATE TABLE IF NOT EXISTS loyalty_rewards (
  id uuid PRIMARY KEY,
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  tier_code text,
  trigger text NOT NULL CHECK (trigger IN ('BIRTHDAY', 'TIER')),
  points_bonus integer NOT NULL CHECK (points_bonus >= 0),
  active boolean NOT NULL
);

CREATE TABLE IF NOT EXISTS loyalty_accounts (
  user_id uuid PRIMARY KEY,
  available_points integer NOT NULL DEFAULT 0 CHECK (available_points >= 0),
  pending_points integer NOT NULL DEFAULT 0 CHECK (pending_points >= 0),
  lifetime_earned integer NOT NULL DEFAULT 0 CHECK (lifetime_earned >= 0),
  lifetime_redeemed integer NOT NULL DEFAULT 0 CHECK (lifetime_redeemed >= 0),
  tier_id uuid REFERENCES loyalty_tiers(id),
  tier_expires_at timestamptz,
  birth_date date,
  customer_email text
);

CREATE TABLE IF NOT EXISTS loyalty_entries (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  type text NOT NULL,
  points integer NOT NULL CHECK (points <> 0),
  idempotency_key text NOT NULL UNIQUE,
  booking_id uuid,
  payment_id uuid,
  refund_id uuid,
  eligible_cents integer NOT NULL DEFAULT 0,
  reverses_entry_id uuid,
  expires_at timestamptz,
  actor_id uuid,
  reason text,
  unrecovered_points integer NOT NULL DEFAULT 0 CHECK (unrecovered_points >= 0),
  created_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS loyalty_entries_user_idx ON loyalty_entries (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS loyalty_entries_booking_idx ON loyalty_entries (booking_id);

CREATE TABLE IF NOT EXISTS loyalty_lots (
  id uuid PRIMARY KEY,
  entry_id uuid NOT NULL,
  user_id uuid NOT NULL,
  points_remaining integer NOT NULL CHECK (points_remaining >= 0),
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS loyalty_lots_user_idx ON loyalty_lots (user_id, expires_at);

CREATE TABLE IF NOT EXISTS loyalty_allocations (
  id uuid PRIMARY KEY,
  lot_id uuid NOT NULL,
  entry_id uuid NOT NULL,
  points integer NOT NULL CHECK (points > 0)
);

CREATE TABLE IF NOT EXISTS loyalty_redemptions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  hold_id uuid,
  booking_id uuid,
  points integer NOT NULL CHECK (points > 0),
  discount_cents integer NOT NULL CHECK (discount_cents >= 0),
  status text NOT NULL CHECK (status IN ('HELD', 'CAPTURED', 'RELEASED')),
  hold_expires_at timestamptz NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  gross_cents integer NOT NULL,
  cash_cents integer NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS loyalty_redemptions_booking_open_idx
  ON loyalty_redemptions (booking_id) WHERE status IN ('HELD', 'CAPTURED') AND booking_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS loyalty_redemptions_hold_idx ON loyalty_redemptions (hold_id);

CREATE TABLE IF NOT EXISTS loyalty_adjustments (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  entry_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  points_delta integer NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS loyalty_tier_history (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  from_tier text,
  to_tier text NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS outbox (
  event_id uuid PRIMARY KEY,
  topic text NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);

INSERT INTO loyalty_programs (
  id, active, currency, points_expire_days, tier_window, tier_window_days, tier_grace_days,
  credit_timing, earn_on, allow_with_coupons, allow_negative_adjustments, redemption_daily_threshold
) VALUES (
  'c1000000-0000-4000-8000-000000000001', true, 'INR', 365, 'CALENDAR_YEAR', 365, 30,
  'ON_PAYMENT', 'NET_PAID', false, false, 5000
) ON CONFLICT (id) DO NOTHING;

INSERT INTO loyalty_earn_rules (
  id, name, active, venue_id, package_code, booking_kind, include_addons, earn_spend_cents, earn_points, priority
) VALUES (
  'c1000000-0000-4000-8000-000000000002', 'Standard earn', true, NULL, NULL, 'ANY', true, 10000, 5, 1
) ON CONFLICT (id) DO NOTHING;

INSERT INTO loyalty_redeem_rules (
  id, active, points, discount_cents, min_points, max_points, max_percent, eligible_package_codes, eligible_addon_ids
) VALUES (
  'c1000000-0000-4000-8000-000000000003', true, 100, 1000, 100, NULL, 50, '{}', '{}'
) ON CONFLICT (id) DO NOTHING;

INSERT INTO loyalty_tiers (id, code, name, rank, min_spend_cents, min_bookings, multiplier_bps, benefits, active) VALUES
  ('c1000000-0000-4000-8000-000000000011', 'SILVER', 'Silver', 1, 0, 0, 10000, ARRAY['Standard reward points', 'Birthday offer'], true),
  ('c1000000-0000-4000-8000-000000000012', 'GOLD', 'Gold', 2, 500000, 3, 12500, ARRAY['Bonus reward points', 'Special discounts'], true),
  ('c1000000-0000-4000-8000-000000000013', 'PLATINUM', 'Platinum', 3, 2000000, 8, 15000, ARRAY['Higher reward multipliers', 'Exclusive promotions', 'Priority offers'], true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO loyalty_rewards (id, code, name, tier_code, trigger, points_bonus, active) VALUES
  ('c1000000-0000-4000-8000-000000000021', 'BIRTHDAY', 'Birthday offer', NULL, 'BIRTHDAY', 50, true)
ON CONFLICT (id) DO NOTHING;
