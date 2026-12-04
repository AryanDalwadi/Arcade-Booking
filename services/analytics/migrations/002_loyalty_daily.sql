CREATE TABLE IF NOT EXISTS loyalty_daily (
  day date NOT NULL,
  metric text NOT NULL,
  points integer NOT NULL DEFAULT 0 CHECK (points >= 0),
  PRIMARY KEY (day, metric)
);
