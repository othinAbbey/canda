-- Product usage, counted on our own server: how many times each feature was used, per company per day. Only counts: no names, no
-- contents, no addresses, no one's identity. They go with the company if it is deleted, and old days are removed (see RETENTION_ANALYTICS_DAYS).
CREATE TABLE feature_use_counts (
  day DATE NOT NULL, event TEXT NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, event, organization_id)
);
-- Crashes, from browsers and from the server. The same crash is one row with a count. Text is scrubbed of emails, tokens, numbers
-- and query strings before it is saved, and nobody is identified.
CREATE TABLE client_errors (
  id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL UNIQUE,
  source TEXT NOT NULL CHECK (source IN ('browser', 'server')),
  message TEXT NOT NULL, stack TEXT, path TEXT,
  first_seen TIMESTAMPTZ NOT NULL, last_seen TIMESTAMPTZ NOT NULL, n INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX idx_client_errors_seen ON client_errors (last_seen);
