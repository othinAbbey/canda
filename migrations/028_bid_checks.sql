-- The pre-submission bid check: a company uploads the DRAFT of its bid, and the AI compares it with the tender's requirements.
-- Draft documents live with the tender's other documents but are marked as drafts, so the AI that reads a tender's own documents
-- (to build the checklist) never mixes them up with the company's draft.
ALTER TABLE tender_documents ADD COLUMN purpose TEXT NOT NULL DEFAULT 'tender' CHECK (purpose IN ('tender', 'draft'));

-- Every check that was run. The page shows the newest one; `documents` records which draft files it looked at, so the page can say
-- when the files have changed since and the check is out of date.
CREATE TABLE bid_checks (
  id TEXT PRIMARY KEY, created TIMESTAMPTZ NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  tender TEXT NOT NULL REFERENCES tenders(id) ON DELETE CASCADE,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  verdict TEXT NOT NULL CHECK (verdict IN ('ready', 'nearly', 'not_ready')),
  result TEXT NOT NULL,                  -- JSON: summary, per-requirement findings, other issues, rule findings
  documents TEXT NOT NULL                -- JSON: [{ name, sha256 }] of the draft files that were read
);
CREATE INDEX idx_bid_checks_tender ON bid_checks (tender, created);
