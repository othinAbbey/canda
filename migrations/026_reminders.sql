-- Reminders: ones a person sets (by hand or through the assistant), and the automatic ones for bid deadlines.
-- A reminder is shown on the Reminders page and, if the person allows it, emailed and/or texted (only to a verified email or phone).
ALTER TABLE users ADD COLUMN remind_email BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE users ADD COLUMN remind_sms BOOLEAN NOT NULL DEFAULT FALSE;      -- texts cost money: off until the person asks for them

CREATE TABLE reminders (
  id TEXT PRIMARY KEY, created TIMESTAMPTZ NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,                -- who is reminded
  title TEXT NOT NULL, note TEXT,
  remind_at TIMESTAMPTZ NOT NULL,
  tender TEXT REFERENCES tenders(id) ON DELETE CASCADE,                        -- the tender it is about, if any
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed', 'cancelled')),
  source TEXT NOT NULL DEFAULT 'you' CHECK (source IN ('you', 'assistant', 'deadline')),
  auto_key TEXT,                                                               -- deadline reminders: "tender:<id>:3d", so each is sent once per person
  sent_at TIMESTAMPTZ, channels TEXT, error TEXT,
  UNIQUE (user_id, auto_key)
);
CREATE INDEX idx_reminders_due ON reminders (status, remind_at);
CREATE INDEX idx_reminders_user ON reminders (user_id, remind_at);
