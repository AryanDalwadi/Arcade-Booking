ALTER TABLE users ADD COLUMN IF NOT EXISTS account_status text NOT NULL DEFAULT 'REGISTERED';
ALTER TABLE users ADD COLUMN IF NOT EXISTS mobile_verified boolean NOT NULL DEFAULT false;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_account_status_check;
ALTER TABLE users ADD CONSTRAINT users_account_status_check CHECK (account_status IN ('GUEST', 'REGISTERED'));
UPDATE users SET account_status = 'REGISTERED';
UPDATE users SET mobile_verified = true WHERE phone IS NOT NULL;
