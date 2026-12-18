-- The photo, screenshot or PDF a listed tender was taken from. Kept so the AI can read the whole notice (its requirements, deadline,
-- how to get the documents) for every company that adds the tender to its pipeline, not only the few fields typed in.
ALTER TABLE listed_tenders ADD COLUMN notice_name TEXT;
ALTER TABLE listed_tenders ADD COLUMN notice_mime TEXT;
ALTER TABLE listed_tenders ADD COLUMN notice_size INTEGER;
ALTER TABLE listed_tenders ADD COLUMN notice_data BYTEA;
