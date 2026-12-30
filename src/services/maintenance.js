import { DAY } from "../domain/legal.js";
import { maintenanceRepo } from "../repos/maintenance.js";

/**
 * The clean-up job (every hour, in the API process):
 *  - finishes account and company deletions whose grace period is over;
 *  - once a day, removes data that has been kept long enough (docs/COMPLIANCE.md lists how long each kind is kept).
 * It acts on rules, never on anyone's say-so at that moment, and writes what it did to the server log.
 */
export function createMaintenance({ db, mailer, audit, config, clock = () => Date.now() }) {
  const repo = maintenanceRepo(db);
  let timer = null;
  const notify = (to, subject, text) => mailer.send({ to, subject, text }).catch(() => {});

  async function finishDeletions(nowMs) {
    const before = new Date(nowMs - config.legal.deleteGraceDays * DAY).toISOString(), out = { users: 0, organizations: 0 };
    for (const org of await repo.dueOrganizations(before)) {
      const members = await repo.membersOf(org.id);
      await repo.deleteOrganization(org.id, members.map((m) => m.email));
      out.organizations++;
      for (const m of members.filter((x) => x.deletion_requested_at)) await notify(m.email, "Your Buildsuite360 account has been deleted", "As you asked, your account and your company's workspace have been deleted, with everything in them. This cannot be undone.");
      await audit.log(null, { action: "delete", entity: "organizations", id: org.id, summary: `a company workspace and its ${members.length} user${members.length === 1 ? "" : "s"} were deleted (the owner asked)` });
    }
    for (const u of await repo.dueUsers(before)) {
      await repo.deleteUser(u.id, u.email);
      out.users++;
      await notify(u.email, "Your Buildsuite360 account has been deleted", "As you asked, your account has been deleted. What you added to your company's workspace stays with the company, with your name removed. This cannot be undone.");
      await audit.log(null, { action: "delete", entity: "users", id: u.id, summary: "an account was deleted (the person asked)" });   // no email: they are gone
    }
    return out;
  }

  /** Old data goes. Dates are compared as ISO text, which orders the same in PostgreSQL and in the test database. */
  async function retention(nowMs) {
    const ago = (days) => new Date(nowMs - days * DAY).toISOString(), now = new Date(nowMs).toISOString(), out = {};
    if (config.retention.analyticsDays > 0) {
      out.usage_counts = await repo.purge("DELETE FROM feature_use_counts WHERE day < $1", [ago(config.retention.analyticsDays).slice(0, 10)]);
      out.crash_reports = await repo.purge("DELETE FROM client_errors WHERE last_seen < $1", [ago(90)]);
    }
    out.verification_codes = await repo.purge("DELETE FROM verifications WHERE expires < $1", [ago(1)]);
    out.password_reset_codes = await repo.purge("DELETE FROM password_resets WHERE expires < $1", [now]);
    out.reminders = await repo.purge("DELETE FROM reminders WHERE status <> 'pending' AND remind_at < $1", [ago(180)]);
    out.assistant_actions = await repo.purge("DELETE FROM assistant_actions WHERE status <> 'pending' AND created < $1", [ago(90)]);
    out.site_updates = await repo.purge("DELETE FROM site_updates WHERE record_id <> '' AND created < $1", [ago(90)]);
    out.usage_events = await repo.purge("DELETE FROM usage_events WHERE at < $1", [ago(730)]);
    if (config.retention.contactDays > 0) out.contact_messages = await repo.purge("DELETE FROM messages WHERE created < $1", [ago(config.retention.contactDays)]);
    if (config.retention.auditDays > 0) out.audit_entries = await repo.purge("DELETE FROM audit WHERE at < $1", [ago(config.retention.auditDays)]);
    return out;
  }

  return {
    /** One pass (nowMs is passed in by tests): finish due deletions; then, at most once a UTC day, the retention clean-up. */
    async tick(nowMs = clock()) {
      const out = { deleted: await finishDeletions(nowMs), retention: null };
      const day = new Date(nowMs).toISOString().slice(0, 10);
      if ((await repo.lastRetention()) !== day) { out.retention = await retention(nowMs); await repo.setLastRetention(day); }
      return out;
    },
    start() {
      if (!config.maintenance.auto || timer) return;
      const run = () => this.tick().then((r) => { if (r.deleted.users || r.deleted.organizations || r.retention) console.log("maintenance:", JSON.stringify(r)); }).catch((e) => console.error("maintenance:", e.message));
      timer = setInterval(run, 60 * 60_000); timer.unref?.();
      setTimeout(run, 60_000).unref?.();
    },
    stop() { if (timer) clearInterval(timer); timer = null; },
  };
}
