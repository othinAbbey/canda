import { count, one } from "../db/index.js";
import { newId } from "../ids.js";

export const usersRepo = (db) => ({
  byId: (id) => one(db, "SELECT * FROM users WHERE id = $1", [id]),
  byEmail: (email) => one(db, "SELECT * FROM users WHERE email = $1", [email]),
  /** Scoped per organization: "the only admin" must mean the only admin of THIS company, never a count across every tenant. */
  countActiveAdmins: (organizationId) => count(db, "SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND status = 'active' AND organization_id = $1", [organizationId]),
  /** Scoped to one organization -- an admin must never see or manage accounts belonging to a different company. */
  list: (organizationId) => db.query("SELECT id, email, name, role, status, created FROM users WHERE organization_id = $1 ORDER BY created, id", [organizationId]),
  create: (u) => one(db, "INSERT INTO users (id, email, name, role, status, password_hash, token_version, organization_id, created, notify_subcontracts, notify_subcontractors) VALUES ($1,$2,$3,$4,'active',$5,0,$6,$7,FALSE,FALSE) RETURNING *",
    [u.id, u.email, u.name, u.role, u.passwordHash, u.organizationId, u.created]),
  /** Changing the password bumps token_version, which invalidates every token issued before. */
  setPassword: (id, hash) => one(db, "UPDATE users SET password_hash = $1, token_version = token_version + 1 WHERE id = $2 RETURNING *", [hash, id]),
  setRole: (id, role) => one(db, "UPDATE users SET role = $1 WHERE id = $2 RETURNING *", [role, id]),
  /** Signs the person out on every device: every token issued so far stops working. */
  revokeSessions: (id) => one(db, "UPDATE users SET token_version = token_version + 1 WHERE id = $1 RETURNING *", [id]),
  setStatus: (id, status) => one(db, "UPDATE users SET status = $1, token_version = token_version + 1 WHERE id = $2 RETURNING *", [status, id]),
  remove: (id) => one(db, "DELETE FROM users WHERE id = $1 RETURNING *", [id]),

  /** Records what was accepted: the person's current versions, and one evidence row for each of the terms, the privacy policy and the 18+ confirmation. */
  async acceptLegal(id, { termsVersion, privacyVersion, at, source }) {
    const u = await one(db, "UPDATE users SET terms_version = $1, terms_accepted_at = $2, privacy_version = $3, age_confirmed_at = COALESCE(age_confirmed_at, $2) WHERE id = $4 RETURNING *", [termsVersion, at, privacyVersion, id]);
    for (const [kind, version] of [["terms", termsVersion], ["privacy", privacyVersion], ["age", "18+"]]) await db.query("INSERT INTO consents (id, user_id, kind, version, at, source) VALUES ($1,$2,$3,$4,$5,$6)", [newId(), id, kind, version, at, source]);
    return u;
  },
  consentsOf: (id) => db.query("SELECT kind, version, at, source FROM consents WHERE user_id = $1 ORDER BY at, id", [id]),
  /** Marks the account for deletion and signs it out everywhere (the token version moves on). */
  setDeletion: (id, at) => one(db, "UPDATE users SET deletion_requested_at = $1, token_version = token_version + 1 WHERE id = $2 RETURNING *", [at, id]),
  clearDeletion: (id) => one(db, "UPDATE users SET deletion_requested_at = NULL WHERE id = $1 RETURNING *", [id]),
  countActiveInOrganization: (organizationId) => count(db, "SELECT COUNT(*) AS n FROM users WHERE status = 'active' AND organization_id = $1", [organizationId]),

  /** Setting a phone always clears its verification: a new number has not been proved yet. */
  setPhone: (id, phone) => one(db, "UPDATE users SET phone = $1, phone_verified_at = NULL WHERE id = $2 RETURNING *", [phone, id]),
  setReminderPrefs: (id, { email, sms }) => one(db, "UPDATE users SET remind_email = $1, remind_sms = $2 WHERE id = $3 RETURNING *", [email, sms, id]),
  setEmailVerified: (id, at) => one(db, "UPDATE users SET email_verified_at = $1 WHERE id = $2 RETURNING *", [at, id]),
  setPhoneVerified: (id, at) => one(db, "UPDATE users SET phone_verified_at = $1 WHERE id = $2 RETURNING *", [at, id]),
  setNotify: (id, { subcontracts, subcontractors }) => one(db, "UPDATE users SET notify_subcontracts = $1, notify_subcontractors = $2 WHERE id = $3 RETURNING *", [subcontracts, subcontractors, id]),
  /** Active people at other companies, with verified email, to filter by notify_subcontracts / notify_subcontractors
   *  in JS (SQLite and Postgres don't agree on what a boolean column reads back as -- see src/domain/social.js). */
  notifiableCandidates: (excludeOrgId) => db.query("SELECT id, email, name, notify_subcontracts, notify_subcontractors FROM users WHERE status = 'active' AND email_verified_at IS NOT NULL AND organization_id <> $1", [excludeOrgId]),

  async replaceReset(userId, codeHash, expires) {
    await db.query("DELETE FROM password_resets WHERE user_id = $1", [userId]);
    await db.query("INSERT INTO password_resets (user_id, code_hash, expires) VALUES ($1,$2,$3)", [userId, codeHash, expires]);
  },
  findReset: (userId, codeHash) => one(db, "SELECT * FROM password_resets WHERE user_id = $1 AND code_hash = $2", [userId, codeHash]),
  clearResets: (userId) => db.query("DELETE FROM password_resets WHERE user_id = $1", [userId]),
});
