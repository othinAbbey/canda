-- Asking for the bid documents by email: the draft, who it went to, and (when the documents are bought) the proof of payment.
-- status: sent | awaiting_proof (bought: request sent, the payment proof is still to come) | proof_ready | proof_sent

CREATE TABLE document_requests (
  id TEXT PRIMARY KEY, created TIMESTAMPTZ NOT NULL, updated TIMESTAMPTZ,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  tender TEXT NOT NULL REFERENCES tenders(id) ON DELETE CASCADE,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  to_email TEXT NOT NULL, cc TEXT, subject TEXT NOT NULL, body TEXT NOT NULL,
  paid BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'awaiting_proof', 'proof_ready', 'proof_sent')),
  sent_at TIMESTAMPTZ,
  proof_name TEXT, proof_mime TEXT, proof_size INTEGER, proof_data BYTEA, proof_at TIMESTAMPTZ, proof_sent_at TIMESTAMPTZ
);
CREATE INDEX idx_document_requests_tender ON document_requests (tender, created);
