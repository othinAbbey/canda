-- Legal acceptance, the 18+ confirmation, and account deletion.
--
-- What a person agreed to, and when. The current versions of the Terms of Service and the Privacy Policy are set in the server settings
-- (TERMS_VERSION, PRIVACY_VERSION). When a version changes, everyone is asked to accept it again before they can carry on.
-- People who already had an account have no accepted version yet, so they are asked once, at their next visit.
ALTER TABLE users ADD COLUMN terms_version TEXT;
ALTER TABLE users ADD COLUMN terms_accepted_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN privacy_version TEXT;
ALTER TABLE users ADD COLUMN age_confirmed_at TIMESTAMPTZ;

-- Account deletion has a grace period (DELETE_GRACE_DAYS): the account is signed out everywhere and marked here, signing in again
-- cancels it, and when the time is up the data is removed for good. A company is marked too when its only person deletes themself.
ALTER TABLE users ADD COLUMN deletion_requested_at TIMESTAMPTZ;
ALTER TABLE organizations ADD COLUMN deletion_requested_at TIMESTAMPTZ;

-- One row per thing accepted, as evidence of what was agreed and when (removed together with the account).
CREATE TABLE consents (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('terms', 'privacy', 'age')),
  version TEXT NOT NULL,
  at TIMESTAMPTZ NOT NULL,
  source TEXT NOT NULL DEFAULT 'signup'
);
CREATE INDEX idx_consents_user ON consents (user_id, at);
