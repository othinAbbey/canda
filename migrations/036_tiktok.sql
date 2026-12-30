-- The Buildsuite360 team's TikTok account, connected once by signing in to TikTok, so finished advert videos can be sent
-- to its TikTok inbox as DRAFTS (a person finishes and posts them in the TikTok app).
-- The tokens are stored ENCRYPTED (AES-256-GCM with a key that only the server has) and are never sent to a browser.
CREATE TABLE tiktok_account (
  open_id TEXT PRIMARY KEY, created TIMESTAMPTZ NOT NULL, updated TIMESTAMPTZ,
  connected_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  display_name TEXT,
  scope TEXT NOT NULL,
  access_sealed TEXT NOT NULL, access_expires TIMESTAMPTZ NOT NULL,
  refresh_sealed TEXT NOT NULL, refresh_expires TIMESTAMPTZ NOT NULL
);
-- One row per video sent. The video itself is NOT kept here: it goes straight to TikTok.
CREATE TABLE tiktok_uploads (
  id TEXT PRIMARY KEY, created TIMESTAMPTZ NOT NULL, updated TIMESTAMPTZ,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  post TEXT REFERENCES social_posts(id) ON DELETE SET NULL,
  filename TEXT NOT NULL, size INTEGER NOT NULL,
  publish_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'processing', 'in_inbox', 'published', 'failed')),
  fail_reason TEXT
);
CREATE INDEX idx_tiktok_uploads_created ON tiktok_uploads (created);
