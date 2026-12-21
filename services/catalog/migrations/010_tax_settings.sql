CREATE TABLE IF NOT EXISTS tax_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled boolean NOT NULL DEFAULT false,
  gst_rate_bps integer NOT NULL DEFAULT 1800 CHECK (gst_rate_bps >= 0 AND gst_rate_bps <= 10000),
  cgst_rate_bps integer NOT NULL DEFAULT 900 CHECK (cgst_rate_bps >= 0 AND cgst_rate_bps <= 10000),
  sgst_rate_bps integer NOT NULL DEFAULT 900 CHECK (sgst_rate_bps >= 0 AND sgst_rate_bps <= 10000),
  igst_rate_bps integer NOT NULL DEFAULT 1800 CHECK (igst_rate_bps >= 0 AND igst_rate_bps <= 10000),
  mode text NOT NULL DEFAULT 'EXCLUSIVE' CHECK (mode IN ('EXCLUSIVE', 'INCLUSIVE')),
  supplier_state text NOT NULL DEFAULT 'Gujarat',
  place_of_supply_state text NOT NULL DEFAULT 'Gujarat',
  effective_date date NOT NULL DEFAULT CURRENT_DATE,
  gateway_fee_bps integer NOT NULL DEFAULT 200 CHECK (gateway_fee_bps >= 0 AND gateway_fee_bps <= 10000),
  gateway_tax_bps integer NOT NULL DEFAULT 1800 CHECK (gateway_tax_bps >= 0 AND gateway_tax_bps <= 10000),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO tax_settings (id)
VALUES (true)
ON CONFLICT (id) DO NOTHING;
