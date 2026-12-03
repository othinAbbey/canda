import { newId, now } from "../ids.js";
import { one } from "../db/index.js";

/** Reminders (migrations/026_reminders.sql). Every query that answers a person is scoped to them; the timer's queries are not (it serves everyone). */
export const remindersRepo = (db) => ({
  async insert(r) {
    const row = { id: newId(), created: now(), status: "pending", source: "you", ...r };
    const cols = Object.keys(row);
    return one(db, `INSERT INTO reminders (${cols.join(",")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(",")}) RETURNING *`, Object.values(row));
  },
  tender: (id) => one(db, "SELECT id, title, deadline FROM tenders WHERE id = $1", [id]),
  get: (id, userId) => one(db, "SELECT * FROM reminders WHERE id = $1 AND user_id = $2", [id, userId]),
  /** Waiting ones soonest first, then the 30 most recent others. */
  async listFor(userId) {
    const pending = await db.query("SELECT r.*, t.title AS tender_title, t.deadline AS tender_deadline FROM reminders r LEFT JOIN tenders t ON t.id = r.tender WHERE r.user_id = $1 AND r.status = 'pending' ORDER BY r.remind_at, r.id", [userId]);
    const past = await db.query("SELECT r.*, t.title AS tender_title, t.deadline AS tender_deadline FROM reminders r LEFT JOIN tenders t ON t.id = r.tender WHERE r.user_id = $1 AND r.status <> 'pending' ORDER BY r.remind_at DESC, r.id DESC LIMIT 30", [userId]);
    return { pending, past };
  },
  countPending: async (userId) => Number((await one(db, "SELECT COUNT(*) AS n FROM reminders WHERE user_id = $1 AND status = 'pending'", [userId])).n),
  cancel: (id, userId) => one(db, "UPDATE reminders SET status = 'cancelled' WHERE id = $1 AND user_id = $2 AND status = 'pending' RETURNING *", [id, userId]),
  /** Ones whose time has come. */
  due: (nowIso, limit = 100) => db.query("SELECT * FROM reminders WHERE status = 'pending' AND remind_at <= $1 ORDER BY remind_at LIMIT $2", [nowIso, limit]),
  /** Takes a due reminder for sending; false if something else already took it. */
  claim: async (id, at) => (await db.query("UPDATE reminders SET status = 'sent', sent_at = $1 WHERE id = $2 AND status = 'pending' RETURNING id", [at, id])).length > 0,
  finish: (id, { status, channels, error }) => db.query("UPDATE reminders SET status = $1, channels = $2, error = $3 WHERE id = $4", [status, channels || null, error || null, id]),
  /** Each deadline reminder is recorded once per person (the unique auto_key): null if it was already sent. */
  async insertAuto(r) {
    try { return await this.insert({ source: "deadline", status: "sent", ...r }); }
    catch (e) { if (e.kind === "unique") return null; throw e; }
  },
  /** Open bids with a deadline in a window, for every company. */
  tendersClosing: (from, to) => db.query("SELECT id, title, deadline, organization_id, created_by FROM tenders WHERE status IN ('interested', 'bidding') AND deadline >= $1 AND deadline <= $2", [from, to]),
  /** The people a bid's deadline concerns: whoever saved it, who has a task on it, and who is copied on those tasks. */
  tenderPeople: (tenderId, organizationId, createdBy) => db.query(
    `SELECT * FROM users WHERE status = 'active' AND organization_id = $1 AND (id = $2 OR id IN (SELECT assignee FROM tender_tasks WHERE tender = $3)
      OR id IN (SELECT c.user_id FROM tender_task_copies c JOIN tender_tasks k ON k.id = c.task WHERE k.tender = $3))`, [organizationId, createdBy || "", tenderId]),
  /** Sent reminders the person has not looked at yet, for the bot's pop-up. A requirement that is ready by now needs no asking. */
  inbox: (userId, sinceIso) => db.query(
    `SELECT r.*, q.text AS requirement_text, q.status AS requirement_status, q.due_at AS requirement_due_at, t.id AS tender_id, t.title AS tender_title
     FROM reminders r LEFT JOIN tender_requirements q ON q.id = r.requirement LEFT JOIN tenders t ON t.id = COALESCE(r.tender, q.tender)
     WHERE r.user_id = $1 AND r.status = 'sent' AND r.seen_at IS NULL AND r.sent_at >= $2 AND (r.requirement IS NULL OR q.status = 'pending')
     ORDER BY r.sent_at DESC, r.id DESC LIMIT 10`, [userId, sinceIso]),
  markSeen: (id, userId, at) => one(db, "UPDATE reminders SET seen_at = $1 WHERE id = $2 AND user_id = $3 AND seen_at IS NULL RETURNING *", [at, id, userId]),
  /** Requirements still to do whose time passed within the window, on bids that are still open. */
  chaseCandidates: (fromIso, toIso) => db.query(
    `SELECT q.id, q.tender, q.text, q.due_at, t.title AS tender_title, t.organization_id, t.created_by FROM tender_requirements q JOIN tenders t ON t.id = q.tender
     WHERE q.status = 'pending' AND q.due_at IS NOT NULL AND q.due_at > $1 AND q.due_at <= $2 AND t.status IN ('interested', 'bidding')`, [fromIso, toIso]),
  /** Who is responsible for a bid: the people with a task on it, or whoever saved it when nobody has one. */
  async tenderOwners(tenderId, organizationId, createdBy) {
    const owners = await db.query("SELECT * FROM users WHERE status = 'active' AND organization_id = $1 AND id IN (SELECT assignee FROM tender_tasks WHERE tender = $2)", [organizationId, tenderId]);
    return owners.length ? owners : db.query("SELECT * FROM users WHERE status = 'active' AND organization_id = $1 AND id = $2", [organizationId, createdBy || ""]);
  },
  /** Requirements still to do (mandatory first) and how many there are in all, for a bid. */
  async requirementsOf(tenderId) {
    const pending = await db.query("SELECT text, mandatory FROM tender_requirements WHERE tender = $1 AND status = 'pending' ORDER BY CASE WHEN mandatory THEN 0 ELSE 1 END, position", [tenderId]);
    const total = Number((await one(db, "SELECT COUNT(*) AS n FROM tender_requirements WHERE tender = $1 AND status <> 'na'", [tenderId])).n);
    return { pending, total };
  },
  smsSince: async (userId, sinceIso) => Number((await one(db, "SELECT COUNT(*) AS n FROM reminders WHERE user_id = $1 AND channels LIKE '%sms%' AND sent_at >= $2", [userId, sinceIso])).n),
});
