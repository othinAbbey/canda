-- Email and phone verification, and per-person choices for marketplace notifications.
-- Existing accounts (created before this migration) are marked already verified by email, so nobody already using
-- the product is suddenly locked out or nagged; their phone stays unset until they choose to add one.
ALTER TABLE users ADD COLUMN email_verified_at TIMESTAMPTZ;
UPDATE users SET email_verified_at = created;

ALTER TABLE users ADD COLUMN phone TEXT;
ALTER TABLE users ADD COLUMN phone_verified_at TIMESTAMPTZ;

-- Asked at sign-up (and changeable any time under Team & Security): tell me by email about new activity in the
-- shared subcontracts marketplace. Default true, so the question at sign-up is "turn these off?", never a blank state.
ALTER TABLE users ADD COLUMN notify_subcontracts BOOLEAN NOT NULL DEFAULT TRUE;     -- a new subcontract (work offered) is posted
ALTER TABLE users ADD COLUMN notify_subcontractors BOOLEAN NOT NULL DEFAULT TRUE;   -- a new subcontractor (availability) is posted

-- One pending code per person per purpose (email or phone); asking again replaces the one before it.
CREATE TABLE verifications (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('email', 'phone')),
  target TEXT NOT NULL,              -- the address/number the code was sent to, so changing it mid-verify can't confirm the old one
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  sent_at TIMESTAMPTZ NOT NULL,
  expires TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (user_id, kind)
);
