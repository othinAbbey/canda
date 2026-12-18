-- What it costs to bid for a tender: documents, bid security, guarantee fees, site visits, printing, courier...
-- Amounts are never converted between currencies: each currency is totalled on its own.
CREATE TABLE bid_costs (
  id TEXT PRIMARY KEY, created TIMESTAMPTZ NOT NULL, updated TIMESTAMPTZ,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  tender TEXT NOT NULL REFERENCES tenders(id) ON DELETE CASCADE,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('document_fee', 'bid_security', 'guarantee_fee', 'site_visit', 'printing', 'courier', 'notary', 'travel', 'other')),
  label TEXT NOT NULL,
  amount NUMERIC,                                        -- NULL: the notice requires it but no price is known yet
  currency TEXT NOT NULL DEFAULT 'UGX',
  refundable BOOLEAN NOT NULL DEFAULT FALSE,             -- money tied up that comes back if the bid is not won (a cash bid security)
  status TEXT NOT NULL DEFAULT 'estimated' CHECK (status IN ('estimated', 'paid')),
  paid_at TIMESTAMPTZ,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'notice')),
  note TEXT
);
CREATE INDEX idx_bid_costs_tender ON bid_costs (tender, created);
