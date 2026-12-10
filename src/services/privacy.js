import { HttpError, ValidationError } from "../errors.js";
import { now } from "../ids.js";
import { verifyPassword } from "../auth/passwords.js";
import { cleanAcceptance, DAY } from "../domain/legal.js";
import { organizationsRepo } from "../repos/organizations.js";

const MAX_PASSWORD = 200;
// Records a person created, listed in their own data download. (Tables only; files are described, never their contents.)
const CREATED_TABLES = ["projects", "tasks", "costs", "logs", "issues", "tenders", "tender_tasks", "market_listings", "market_responses"];
const clean = (row) => { const { password_hash, token_version, ...rest } = row; return rest; };   // eslint-disable-line no-unused-vars

/**
 * A person's rights over their own data: to accept (or re-accept) the terms, to download everything we hold about them, and to delete
 * their account. Deleting has a grace period: the account is signed out everywhere and marked, signing in again cancels it, and the
 * clean-up job (maintenance.js) removes the data for good when the time is up.
 */
export function createPrivacy({ db, users, accounts, audit, mailer, config, limiter }) {
  const orgs = organizationsRepo(db);
  const exports = new Map();                                                        // one download every few minutes per person
  const graceDays = () => config.legal.deleteGraceDays;
  const notify = (to, subject, text) => mailer.send({ to, subject, text }).catch(() => {});

  return {
    /** Accept the current Terms and Privacy Policy and confirm being 18 or older. */
    async accept(user, body) {
      cleanAcceptance(body);
      const u = await users.acceptLegal(user.id, { termsVersion: config.legal.termsVersion, privacyVersion: config.legal.privacyVersion, at: now(), source: "update" });
      await audit.log(u, { action: "update", entity: "users", id: u.id, summary: `accepted the Terms (${config.legal.termsVersion}) and Privacy Policy (${config.legal.privacyVersion}) and confirmed being 18 or older` });
      return accounts.pub(u);
    },

    /**
     * Delete my account. Needs the password and the word DELETE.
     *  - the only person in the company: the whole company workspace goes too (its projects, tenders, files, everything);
     *  - an administrator while they are the company's only administrator, with others still in it: refused until someone else is an administrator;
     *  - anyone else: just their own account and personal records go; what they added to the company stays, with no name on it.
     */
    async requestDeletion(user, { password, confirm } = {}, ip) {
      if (limiter.blocked(`auth:${ip}`)) throw new HttpError(429, "too many attempts, try again in a few minutes", limiter.retryAfter(`auth:${ip}`));
      if (!verifyPassword(String(password || "").slice(0, MAX_PASSWORD), user.password_hash)) { limiter.strike(`auth:${ip}`); throw new ValidationError("your password is wrong"); }
      if (String(confirm || "").trim().toUpperCase() !== "DELETE") throw new ValidationError("type DELETE to confirm");
      if (user.deletion_requested_at) throw new ValidationError("your account is already scheduled for deletion");
      const others = (await users.countActiveInOrganization(user.organization_id)) - 1;
      const wholeCompany = others <= 0;
      if (!wholeCompany && user.role === "admin" && (await users.countActiveAdmins(user.organization_id)) <= 1) {
        throw new ValidationError("You are the only administrator. Make someone else an administrator first (Team & Security), then delete your account.");
      }
      const at = now(), until = new Date(Date.now() + graceDays() * DAY).toISOString();
      await users.setDeletion(user.id, at);
      if (wholeCompany) await orgs.setDeletion(user.organization_id, at);
      await audit.log(user, { action: "update", entity: "users", id: user.id, summary: wholeCompany ? "asked to delete their account and the company workspace" : "asked to delete their account" });
      await notify(user.email, "Your Buildsuite360 account will be deleted",
        `You asked to delete your Buildsuite360 account${wholeCompany ? " and your company's workspace, with everything in it" : ""}.\n\nIt will be deleted for good on ${until.slice(0, 10)}. To change your mind, just sign in again before then and the deletion is cancelled.\n\nIf you did not ask for this, sign in now to cancel it and change your password.`);
      return { scheduled: true, whole_company: wholeCompany, delete_on: until, grace_days: graceDays() };
    },

    /** Everything we hold about this person, as a file they can keep (their right of access and to take their data with them). */
    async exportMine(user) {
      const last = exports.get(user.id);
      if (last && Date.now() - last < 60_000) throw new HttpError(429, "please wait a minute before downloading your data again");
      exports.set(user.id, Date.now());
      const q = (sql) => db.query(sql, [user.id]);
      const created = {};
      for (const t of CREATED_TABLES) created[t] = await q(`SELECT * FROM ${t} WHERE created_by = $1`);          // table names are constants above
      const org = await orgs.byId(user.organization_id);
      const out = {
        exported_at: now(),
        about: "Everything Buildsuite360 holds that is about you personally. What you added to your company's workspace (projects, tenders, costs, logs, issues) is listed under created_records. Your company's other data belongs to your company: ask your administrator.",
        profile: clean(user),
        company: org ? { id: org.id, name: org.name } : null,
        consents: await users.consentsOf(user.id),
        subscription: await q("SELECT plan_code, status, current_period_end FROM subscriptions WHERE user_id = $1"),
        reminders: await q("SELECT created, title, note, remind_at, status, source, channels FROM reminders WHERE user_id = $1 ORDER BY remind_at"),
        assistant_requests: await q("SELECT created, tool, summary, status FROM assistant_actions WHERE user_id = $1 ORDER BY created"),
        chat_messages: await q("SELECT created, room, kind, body FROM chat_messages WHERE user_id = $1 ORDER BY created"),
        uploaded_files: await q("SELECT created, project, name, size, category, note FROM files WHERE uploaded_by = $1 ORDER BY created"),
        activity: await q("SELECT at, action, entity, summary FROM audit WHERE user_id = $1 ORDER BY at"),
        created_records: created,
      };
      await audit.log(user, { action: "export", entity: "users", id: user.id, summary: "downloaded their personal data" });
      return out;
    },
  };
}
