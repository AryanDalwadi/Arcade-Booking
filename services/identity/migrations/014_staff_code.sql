ALTER TABLE users ADD COLUMN IF NOT EXISTS staff_code text;
CREATE UNIQUE INDEX IF NOT EXISTS users_staff_code_key ON users (staff_code) WHERE staff_code IS NOT NULL;
