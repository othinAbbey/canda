-- Updates sent from the offline site app. The phone gives each update its own id (client_id) when it is written, so sending it
-- again after a dropped connection can never save it twice: the second attempt finds this row and returns the first result.
CREATE TABLE site_updates (
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('log', 'issue', 'photo')),
  record_id TEXT NOT NULL DEFAULT '',        -- the saved log, issue or file; empty while it is still being saved
  user_id TEXT,
  created TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (organization_id, client_id)
);
