CREATE TABLE IF NOT EXISTS party_hold_toppings (
  hold_id uuid NOT NULL REFERENCES party_holds(id) ON DELETE CASCADE,
  line_key text NOT NULL,
  topping_key text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (hold_id, line_key, topping_key),
  FOREIGN KEY (hold_id, line_key) REFERENCES party_hold_addons (hold_id, line_key) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS booking_toppings (
  booking_id uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  line_key text NOT NULL,
  topping_key text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (booking_id, line_key, topping_key),
  FOREIGN KEY (booking_id, line_key) REFERENCES booking_addons (booking_id, line_key) ON DELETE CASCADE
);
