CREATE INDEX IF NOT EXISTS payment_events_payment_status_created_idx
  ON payment_events (payment_id, to_status, created_at);

CREATE INDEX IF NOT EXISTS payment_events_status_created_idx
  ON payment_events (to_status, created_at);

CREATE INDEX IF NOT EXISTS refunds_created_at_idx
  ON refunds (created_at)
  WHERE status <> 'REFUND_FAILED';
