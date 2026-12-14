CREATE TABLE IF NOT EXISTS coupons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  description text NOT NULL DEFAULT '',
  visibility text NOT NULL DEFAULT 'PRIVATE' CHECK (visibility IN ('PUBLIC', 'PRIVATE')),
  discount_type text NOT NULL CHECK (discount_type IN ('PERCENT', 'FIXED')),
  target text NOT NULL CHECK (target IN ('ORDER', 'PACKAGE', 'ADDON')),
  discount_value integer NOT NULL CHECK (discount_value > 0),
  min_subtotal_cents integer NOT NULL DEFAULT 0 CHECK (min_subtotal_cents >= 0),
  max_discount_cents integer CHECK (max_discount_cents IS NULL OR max_discount_cents >= 0),
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  usage_limit integer CHECK (usage_limit IS NULL OR usage_limit > 0),
  per_customer_limit integer NOT NULL DEFAULT 1 CHECK (per_customer_limit > 0),
  booking_kinds text[] NOT NULL DEFAULT '{PARTY,MACHINE}',
  weekday_mode text NOT NULL DEFAULT 'ANY' CHECK (weekday_mode IN ('ANY', 'WEEKDAY', 'WEEKEND')),
  first_booking_only boolean NOT NULL DEFAULT false,
  birthday_month_only boolean NOT NULL DEFAULT false,
  tier_codes text[] NOT NULL DEFAULT '{}',
  stack_with_promotion boolean NOT NULL DEFAULT true,
  stack_with_loyalty boolean NOT NULL DEFAULT true,
  active boolean NOT NULL DEFAULT true,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_on >= starts_on)
);

CREATE TABLE IF NOT EXISTS coupon_venues (
  coupon_id uuid NOT NULL REFERENCES coupons(id) ON DELETE CASCADE,
  venue_id uuid NOT NULL,
  PRIMARY KEY (coupon_id, venue_id)
);
CREATE TABLE IF NOT EXISTS coupon_packages (
  coupon_id uuid NOT NULL REFERENCES coupons(id) ON DELETE CASCADE,
  package_code text NOT NULL,
  PRIMARY KEY (coupon_id, package_code)
);
CREATE TABLE IF NOT EXISTS coupon_addons (
  coupon_id uuid NOT NULL REFERENCES coupons(id) ON DELETE CASCADE,
  addon_id uuid NOT NULL,
  PRIMARY KEY (coupon_id, addon_id)
);
CREATE TABLE IF NOT EXISTS coupon_customers (
  coupon_id uuid NOT NULL REFERENCES coupons(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  PRIMARY KEY (coupon_id, user_id)
);

CREATE TABLE IF NOT EXISTS promotions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  visibility text NOT NULL DEFAULT 'PUBLIC' CHECK (visibility IN ('PUBLIC', 'PRIVATE')),
  discount_type text NOT NULL CHECK (discount_type IN ('PERCENT', 'FIXED')),
  target text NOT NULL CHECK (target IN ('ORDER', 'PACKAGE', 'ADDON')),
  discount_value integer NOT NULL CHECK (discount_value > 0),
  min_subtotal_cents integer NOT NULL DEFAULT 0 CHECK (min_subtotal_cents >= 0),
  max_discount_cents integer CHECK (max_discount_cents IS NULL OR max_discount_cents >= 0),
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  usage_limit integer CHECK (usage_limit IS NULL OR usage_limit > 0),
  per_customer_limit integer NOT NULL DEFAULT 100 CHECK (per_customer_limit > 0),
  booking_kinds text[] NOT NULL DEFAULT '{PARTY,MACHINE}',
  weekday_mode text NOT NULL DEFAULT 'ANY' CHECK (weekday_mode IN ('ANY', 'WEEKDAY', 'WEEKEND')),
  first_booking_only boolean NOT NULL DEFAULT false,
  birthday_month_only boolean NOT NULL DEFAULT false,
  tier_codes text[] NOT NULL DEFAULT '{}',
  stack_with_coupon boolean NOT NULL DEFAULT true,
  stack_with_loyalty boolean NOT NULL DEFAULT true,
  priority integer NOT NULL DEFAULT 100,
  active boolean NOT NULL DEFAULT true,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_on >= starts_on)
);

CREATE TABLE IF NOT EXISTS promotion_venues (
  promotion_id uuid NOT NULL REFERENCES promotions(id) ON DELETE CASCADE,
  venue_id uuid NOT NULL,
  PRIMARY KEY (promotion_id, venue_id)
);
CREATE TABLE IF NOT EXISTS promotion_packages (
  promotion_id uuid NOT NULL REFERENCES promotions(id) ON DELETE CASCADE,
  package_code text NOT NULL,
  PRIMARY KEY (promotion_id, package_code)
);
CREATE TABLE IF NOT EXISTS promotion_addons (
  promotion_id uuid NOT NULL REFERENCES promotions(id) ON DELETE CASCADE,
  addon_id uuid NOT NULL,
  PRIMARY KEY (promotion_id, addon_id)
);
CREATE TABLE IF NOT EXISTS promotion_customers (
  promotion_id uuid NOT NULL REFERENCES promotions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  PRIMARY KEY (promotion_id, user_id)
);

CREATE TABLE IF NOT EXISTS discount_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coupon_id uuid REFERENCES coupons(id),
  promotion_id uuid REFERENCES promotions(id),
  booking_id uuid,
  hold_id uuid,
  user_id uuid,
  status text NOT NULL CHECK (status IN ('RESERVED', 'REDEEMED', 'RELEASED')),
  discount_cents integer NOT NULL CHECK (discount_cents >= 0),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  redeemed_at timestamptz,
  released_at timestamptz,
  CHECK ((coupon_id IS NULL) <> (promotion_id IS NULL))
);

CREATE INDEX IF NOT EXISTS discount_redemptions_coupon_open_idx
  ON discount_redemptions (coupon_id) WHERE status IN ('RESERVED', 'REDEEMED');
CREATE INDEX IF NOT EXISTS discount_redemptions_promotion_open_idx
  ON discount_redemptions (promotion_id) WHERE status IN ('RESERVED', 'REDEEMED');
CREATE INDEX IF NOT EXISTS discount_redemptions_booking_idx ON discount_redemptions (booking_id);
CREATE INDEX IF NOT EXISTS discount_redemptions_hold_idx ON discount_redemptions (hold_id);

ALTER TABLE party_holds ADD COLUMN IF NOT EXISTS package_cents integer NOT NULL DEFAULT 0 CHECK (package_cents >= 0);
ALTER TABLE party_holds ADD COLUMN IF NOT EXISTS promotion_discount_cents integer NOT NULL DEFAULT 0 CHECK (promotion_discount_cents >= 0);
ALTER TABLE party_holds ADD COLUMN IF NOT EXISTS coupon_discount_cents integer NOT NULL DEFAULT 0 CHECK (coupon_discount_cents >= 0);
ALTER TABLE party_holds ADD COLUMN IF NOT EXISTS coupon_code text;
ALTER TABLE party_holds ADD COLUMN IF NOT EXISTS promotion_id uuid;

ALTER TABLE bookings ADD COLUMN IF NOT EXISTS package_cents integer NOT NULL DEFAULT 0 CHECK (package_cents >= 0);
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS promotion_discount_cents integer NOT NULL DEFAULT 0 CHECK (promotion_discount_cents >= 0);
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS coupon_discount_cents integer NOT NULL DEFAULT 0 CHECK (coupon_discount_cents >= 0);
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS coupon_code text;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS promotion_id uuid;
