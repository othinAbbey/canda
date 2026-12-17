-- Tenders the Buildsuite360 team lists by hand (typed in, or read from a photo of a newspaper notice).
-- Unlike the pipeline (private to one company), these are visible to every company in the tender search.

CREATE TABLE listed_tenders (
  id TEXT PRIMARY KEY, created TIMESTAMPTZ NOT NULL, updated TIMESTAMPTZ,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  title TEXT NOT NULL, buyer TEXT, country TEXT NOT NULL DEFAULT 'Uganda', type TEXT, method TEXT,
  reference TEXT, description TEXT, published DATE, deadline DATE, url TEXT
);
CREATE INDEX idx_listed_tenders_deadline ON listed_tenders (deadline);
