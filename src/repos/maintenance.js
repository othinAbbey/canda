import { one } from "../db/index.js";

/** Deleting accounts for good, and removing old data (see services/maintenance.js and docs/COMPLIANCE.md). The only SQL that deletes in bulk. */
export const maintenanceRepo = (db) => ({
  dueUsers: (beforeIso) => db.query("SELECT * FROM users WHERE deletion_requested_at IS NOT NULL AND deletion_requested_at <= $1", [beforeIso]),
  dueOrganizations: (beforeIso) => db.query("SELECT * FROM organizations WHERE deletion_requested_at IS NOT NULL AND deletion_requested_at <= $1", [beforeIso]),
  membersOf: (organizationId) => db.query("SELECT id, email, name, deletion_requested_at FROM users WHERE organization_id = $1", [organizationId]),

  /**
   * One person leaves: their name comes off the audit trail, the messages they sent through the Contact form go, and the account goes
   * (which removes their reminders, codes, consents and so on). What they added to the company stays, with no author.
   */
  async deleteUser(id, email) {
    await db.query("UPDATE audit SET user_id = NULL, user_email = 'deleted user' WHERE user_id = $1 OR LOWER(user_email) = $2", [id, String(email).toLowerCase()]);
    await db.query("DELETE FROM messages WHERE LOWER(email) = $1", [String(email).toLowerCase()]);
    await db.query("DELETE FROM users WHERE id = $1", [id]);
  },
  /** A whole company leaves: everything it owns goes with it (its people, projects, tenders, files, audit trail, inbox), by the links in the database. */
  async deleteOrganization(id, emails) {
    for (const e of emails) await db.query("DELETE FROM messages WHERE LOWER(email) = $1", [String(e).toLowerCase()]);     // messages its people sent to other companies
    await db.query("DELETE FROM organizations WHERE id = $1", [id]);
  },

  // ---- retention: each returns how many rows went ----
  async purge(sql, params) { return (await db.query(`${sql} RETURNING 1 AS n`, params)).length; },
  lastRetention: async () => (await one(db, "SELECT value FROM settings WHERE key = 'last_retention'"))?.value || null,
  setLastRetention: (day) => db.query("INSERT INTO settings (key, value) VALUES ('last_retention', $1) ON CONFLICT (key) DO UPDATE SET value = excluded.value", [day]),
});
