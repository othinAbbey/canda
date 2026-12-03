import { one } from "../db/index.js";

/** Pending email/phone verification codes: one row per person per kind (see migrations/023_verification.sql). */
export const verificationsRepo = (db) => ({
  get: (userId, kind) => one(db, "SELECT * FROM verifications WHERE user_id = $1 AND kind = $2", [userId, kind]),
  /** Replaces any earlier code for this person and kind (asking again starts over). */
  async replace(userId, kind, { target, codeHash, sentAt, expires }) {
    await db.query("DELETE FROM verifications WHERE user_id = $1 AND kind = $2", [userId, kind]);
    await db.query("INSERT INTO verifications (user_id, kind, target, code_hash, attempts, sent_at, expires) VALUES ($1,$2,$3,$4,0,$5,$6)",
      [userId, kind, target, codeHash, sentAt, expires]);
  },
  bumpAttempts: (userId, kind) => db.query("UPDATE verifications SET attempts = attempts + 1 WHERE user_id = $1 AND kind = $2", [userId, kind]),
  clear: (userId, kind) => db.query("DELETE FROM verifications WHERE user_id = $1 AND kind = $2", [userId, kind]),
});
