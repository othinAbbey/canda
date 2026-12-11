-- A document uploaded against a company task also lives in the company library. This says which task it was uploaded for,
-- so the task can list it. If the task is removed the document stays in the library.
ALTER TABLE company_documents ADD COLUMN task TEXT REFERENCES tender_tasks(id) ON DELETE SET NULL;
CREATE INDEX idx_company_documents_task ON company_documents (task);
