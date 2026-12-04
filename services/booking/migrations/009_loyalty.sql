ALTER TABLE party_holds ADD COLUMN IF NOT EXISTS loyalty_discount_cents integer NOT NULL DEFAULT 0 CHECK (loyalty_discount_cents >= 0);
ALTER TABLE party_holds ADD COLUMN IF NOT EXISTS loyalty_points integer NOT NULL DEFAULT 0 CHECK (loyalty_points >= 0);
ALTER TABLE party_holds ADD COLUMN IF NOT EXISTS loyalty_redemption_id uuid;

ALTER TABLE bookings ADD COLUMN IF NOT EXISTS loyalty_discount_cents integer NOT NULL DEFAULT 0 CHECK (loyalty_discount_cents >= 0);
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS loyalty_points integer NOT NULL DEFAULT 0 CHECK (loyalty_points >= 0);
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS loyalty_redemption_id uuid;
