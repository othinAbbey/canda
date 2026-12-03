-- The offline site app can now send expenses as well as logs, issues and photos. The kind column's list of allowed values is part of
-- the table definition, so the table is rebuilt (the portable way: both PostgreSQL and the test database can do this) to allow 'cost'.
CREATE TABLE site_updates_v2 (
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('log', 'issue', 'photo', 'cost')),
  record_id TEXT NOT NULL DEFAULT '',
  user_id TEXT,
  created TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (organization_id, client_id)
);
INSERT INTO site_updates_v2 (organization_id, client_id, kind, record_id, user_id, created) SELECT organization_id, client_id, kind, record_id, user_id, created FROM site_updates;
DROP TABLE site_updates;
ALTER TABLE site_updates_v2 RENAME TO site_updates;
