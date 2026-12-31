ALTER TABLE ai_conversations
  ADD COLUMN IF NOT EXISTS booking_draft jsonb NOT NULL DEFAULT '{}'::jsonb;
