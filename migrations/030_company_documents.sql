-- The company's document library: the papers most tenders ask for (registration, trading licence, tax clearance, audited accounts, CVs...).
-- They are uploaded once; when a tender's requirements are known, the system compares them with this library and says how ready the company is.
-- `kind` says what sort of document it is (see domain/readiness.js), `expires` is the date it stops being valid (so an expired certificate is not counted),
-- `summary` is a short plain description (written by the AI when it is on, or by the person).
CREATE TABLE company_documents (
  id TEXT PRIMARY KEY, created TIMESTAMPTZ NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL, mime TEXT, size INTEGER NOT NULL, sha256 TEXT,
  kind TEXT NOT NULL DEFAULT 'other',
  title TEXT, issuer TEXT, expires DATE, summary TEXT, note TEXT,
  classified_by TEXT,                    -- 'person' | 'ai' | NULL: who chose the kind, so the page can say "check this"
  uploaded_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  data BYTEA NOT NULL
);
CREATE INDEX idx_company_documents_org ON company_documents (organization_id, kind);

-- Every readiness check run for a tender. The page shows the newest; `library` and `requirements` are fingerprints of what it looked at,
-- so the page can say when the library or the checklist has changed since.
CREATE TABLE readiness_checks (
  id TEXT PRIMARY KEY, created TIMESTAMPTZ NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  tender TEXT NOT NULL REFERENCES tenders(id) ON DELETE CASCADE,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  score INTEGER NOT NULL, verdict TEXT NOT NULL CHECK (verdict IN ('ready', 'nearly', 'not_ready')),
  result TEXT NOT NULL,                  -- JSON: per-requirement findings, summary
  library TEXT NOT NULL, requirements TEXT NOT NULL
);
CREATE INDEX idx_readiness_tender ON readiness_checks (tender, created);
