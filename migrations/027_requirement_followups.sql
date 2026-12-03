-- The bot follows up on bid requirements: "How far with the bank statement? We were due to have it by end of day."
-- A requirement can have a due time (due_at). When it passes and the requirement is still to do, the people responsible are asked.
ALTER TABLE tender_requirements ADD COLUMN due_at TIMESTAMPTZ;

-- Reminders now also carry the bot's own wording (message), the requirement they ask about, and whether the person has seen the
-- pop-up yet (seen_at). A new kind of reminder ('requirement') widens the list of allowed sources, and that list is part of the
-- table definition, so the table is rebuilt (the portable way: PostgreSQL and the test database both do this).
CREATE TABLE reminders_v2 (
  id TEXT PRIMARY KEY, created TIMESTAMPTZ NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL, note TEXT, message TEXT,
  remind_at TIMESTAMPTZ NOT NULL,
  tender TEXT REFERENCES tenders(id) ON DELETE CASCADE,
  requirement TEXT REFERENCES tender_requirements(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed', 'cancelled')),
  source TEXT NOT NULL DEFAULT 'you' CHECK (source IN ('you', 'assistant', 'deadline', 'requirement')),
  auto_key TEXT,
  sent_at TIMESTAMPTZ, channels TEXT, error TEXT,
  seen_at TIMESTAMPTZ,
  UNIQUE (user_id, auto_key)
);
INSERT INTO reminders_v2 (id, created, organization_id, user_id, title, note, remind_at, tender, status, source, auto_key, sent_at, channels, error, seen_at)
  SELECT id, created, organization_id, user_id, title, note, remind_at, tender, status, source, auto_key, sent_at, channels, error,
         CASE WHEN status <> 'pending' THEN COALESCE(sent_at, created) END      -- ones sent before this change count as seen: no old pop-ups
  FROM reminders;
DROP TABLE reminders;
ALTER TABLE reminders_v2 RENAME TO reminders;
CREATE INDEX idx_reminders_due ON reminders (status, remind_at);
CREATE INDEX idx_reminders_user ON reminders (user_id, remind_at);
CREATE INDEX idx_reminders_inbox ON reminders (user_id, status, seen_at);
