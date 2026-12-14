CREATE TABLE IF NOT EXISTS party_hold_addons (
  hold_id uuid NOT NULL REFERENCES party_holds(id) ON DELETE CASCADE,
  addon_id uuid NOT NULL,
  name text NOT NULL,
  pricing_model text NOT NULL,
  unit_price_cents integer NOT NULL CHECK (unit_price_cents >= 0),
  quantity integer NOT NULL CHECK (quantity > 0),
  guest_count integer NOT NULL CHECK (guest_count > 0),
  line_total_cents integer NOT NULL CHECK (line_total_cents >= 0),
  currency char(3) NOT NULL,
  PRIMARY KEY (hold_id, addon_id)
);

CREATE INDEX IF NOT EXISTS party_hold_addons_addon_idx ON party_hold_addons (addon_id);

CREATE TABLE IF NOT EXISTS booking_addons (
  booking_id uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  addon_id uuid NOT NULL,
  name text NOT NULL,
  pricing_model text NOT NULL,
  unit_price_cents integer NOT NULL CHECK (unit_price_cents >= 0),
  quantity integer NOT NULL CHECK (quantity > 0),
  guest_count integer NOT NULL CHECK (guest_count > 0),
  line_total_cents integer NOT NULL CHECK (line_total_cents >= 0),
  currency char(3) NOT NULL,
  PRIMARY KEY (booking_id, addon_id)
);

CREATE INDEX IF NOT EXISTS booking_addons_addon_idx ON booking_addons (addon_id);
