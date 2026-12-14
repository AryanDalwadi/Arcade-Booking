CREATE TABLE IF NOT EXISTS addon_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS party_addons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id uuid NOT NULL REFERENCES addon_categories(id),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  image_url text NOT NULL DEFAULT '',
  pricing_model text NOT NULL CHECK (pricing_model IN ('FIXED', 'PER_GUEST', 'PER_UNIT')),
  unit_price_cents integer NOT NULL CHECK (unit_price_cents >= 0),
  currency char(3) NOT NULL DEFAULT 'INR',
  unit_label text NOT NULL DEFAULT '',
  min_qty integer NOT NULL DEFAULT 1 CHECK (min_qty >= 1),
  max_qty integer NOT NULL DEFAULT 1 CHECK (max_qty >= min_qty),
  cutoff_hours integer NOT NULL DEFAULT 0 CHECK (cutoff_hours BETWEEN 0 AND 720),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS party_addons_category_idx ON party_addons (category_id);

CREATE TABLE IF NOT EXISTS venue_addons (
  venue_id uuid NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  addon_id uuid NOT NULL REFERENCES party_addons(id) ON DELETE CASCADE,
  price_cents integer CHECK (price_cents IS NULL OR price_cents >= 0),
  stock_qty integer CHECK (stock_qty IS NULL OR stock_qty >= 0),
  active boolean NOT NULL DEFAULT true,
  PRIMARY KEY (venue_id, addon_id)
);

INSERT INTO addon_categories (id, code, name, sort_order)
VALUES
  ('d1000000-0000-4000-8000-000000000001', 'CAKES', 'Birthday cakes', 1),
  ('d1000000-0000-4000-8000-000000000002', 'DECORATIONS', 'Decorations', 2),
  ('d1000000-0000-4000-8000-000000000003', 'BALLOONS', 'Balloon arrangements', 3),
  ('d1000000-0000-4000-8000-000000000004', 'FOOD', 'Food packages', 4),
  ('d1000000-0000-4000-8000-000000000005', 'BEVERAGES', 'Beverages', 5),
  ('d1000000-0000-4000-8000-000000000006', 'RETURN_GIFTS', 'Return gifts', 6),
  ('d1000000-0000-4000-8000-000000000007', 'EXTRA_PLAY', 'Extra gaming time', 7),
  ('d1000000-0000-4000-8000-000000000008', 'GAME_CREDITS', 'Additional game credits', 8),
  ('d1000000-0000-4000-8000-000000000009', 'SPECIAL', 'Special birthday arrangements', 9),
  ('d1000000-0000-4000-8000-00000000000a', 'PHOTOGRAPHY', 'Photography services', 10)
ON CONFLICT (id) DO NOTHING;
