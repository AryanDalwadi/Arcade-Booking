CREATE TABLE IF NOT EXISTS venue_addon_size_stock (
  venue_id uuid NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  size_id uuid NOT NULL REFERENCES party_addon_sizes(id) ON DELETE CASCADE,
  stock_qty integer NOT NULL CHECK (stock_qty >= 0),
  PRIMARY KEY (venue_id, size_id)
);

CREATE TABLE IF NOT EXISTS venue_topping_stock (
  venue_id uuid NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  topping_key text NOT NULL,
  stock_qty integer NOT NULL CHECK (stock_qty >= 0),
  PRIMARY KEY (venue_id, topping_key)
);
