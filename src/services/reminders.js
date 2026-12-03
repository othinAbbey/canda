import { can } from "../auth/permissions.js";
import { ValidationError, notFound } from "../errors.js";
import { AUTO_DAYS, addDays, atKampala, cleanReminder, countdown, daysBetween, kampalaDay, kampalaHour, nudgeMessage, outstandingLine } from "../domain/reminders.js";
import { remindersRepo } from "../repos/reminders.js";

const truthy = (v) => v === true || v === 1;
const MAX_PENDING = 100, SMS_PER_DAY = 10, DAY = 86400000;
const CHASE_FROM = 7, CHASE_TO = 20;            // the bot chases requirements between 07:00 and 20:00 Kampala time, never at night
const INBOX_DAYS = 3;                             // an unanswered pop-up is dropped after this many days       // a person can have this many waiting; at most this many texts a day (they cost money)

/**
 * Reminders. Two kinds:
 *  - ones a person sets, by hand or by asking the assistant ("remind me 3 days before the Kyengera tender closes");
 *  - automatic ones for bids: every tender marked interested or bidding reminds the people on it 7, 3 and 1 days before it closes, and on the day.
 * A reminder is always shown on the Reminders page. It is also emailed, and/or texted, if the person allows it and the address or
 * number is verified (see accounts.js). A timer checks every few minutes; day-based reminders go out from 08:00 Kampala time.
 */
export function createReminders({ db, resources, users, bids, mailer, sms, audit, config, clock = () => Date.now() }) {
  const repo = remindersRepo(db);
  let timer = null;

  /** Delivers one message to one person on the channels they chose; says what happened. Never throws. */
  async function deliver(u, { subject, text, short }) {
    const channels = [], errors = [];
    if (truthy(u.remind_email) && u.email_verified_at) {
      try { await mailer.send({ to: u.email, subject, text }); channels.push("email"); } catch (e) { errors.push(`email: ${e.message}`); }
    }
    if (truthy(u.remind_sms) && u.phone && u.phone_verified_at && (await repo.smsSince(u.id, new Date(clock() - 86400000).toISOString())) < SMS_PER_DAY) {
      try { await sms.send({ to: u.phone, message: short }); channels.push("sms"); } catch (e) { errors.push(`text: ${e.message}`); }
    }
    const error = errors.join("; ").slice(0, 300) || null;
    if (!channels.length && error) return { status: "failed", channels: null, error };
    return { status: "sent", channels: channels.join(",") || "app", error };    // "app": nothing to send to, but it is on their Reminders page
  }
  const footer = "Set in Buildsuite360. Change or cancel reminders, and choose how you hear about them, under Reminders and Team & Security.";

  async function sendOwn(r) {
    const u = await users.byId(r.user_id);
    if (!u || u.status !== "active") return repo.finish(r.id, { status: "failed", error: "the person is no longer on the team" });
    let line = "";
    if (r.tender) {
      const t = await repo.tender(r.tender), left = t?.deadline ? daysBetween(kampalaDay(clock()), String(t.deadline).slice(0, 10)) : null;
      if (t) line = `Tender: ${t.title}${left === null ? "" : `, ${countdown(left)} (${String(t.deadline).slice(0, 10)})`}.`;
    }
    const res = await deliver(u, { subject: `Reminder: ${r.title}`, text: [r.title, r.note, line, footer].filter(Boolean).join("\n\n"), short: `Buildsuite360 reminder: ${r.title}${line ? ` ${line}` : ""}`.slice(0, 300) });
    return repo.finish(r.id, res);
  }

  /** Bids closing in 7, 3 or 1 days, or today: one reminder per person per milestone, whoever saved the tender or works on it. */
  async function deadlineReminders(nowMs) {
    const today = kampalaDay(nowMs), at = new Date(nowMs).toISOString();
    let sent = 0;
    for (const t of await repo.tendersClosing(today, addDays(today, Math.max(...AUTO_DAYS)))) {
      const deadline = String(t.deadline).slice(0, 10), left = daysBetween(today, deadline);
      if (!AUTO_DAYS.includes(left)) continue;
      const { pending, total } = await repo.requirementsOf(t.id), todo = outstandingLine(pending, total);
      for (const u of await repo.tenderPeople(t.id, t.organization_id, t.created_by)) {
        const title = `Bid ${countdown(left)}: ${t.title}`, message = [`${title}.`, todo].filter(Boolean).join(" ");
        const row = await repo.insertAuto({ organization_id: t.organization_id, user_id: u.id, title, message, remind_at: at, sent_at: at, tender: t.id, auto_key: `tender:${t.id}:${left}d` });
        if (!row) continue;                                                       // this person already had this one
        await repo.finish(row.id, await deliver(u, { subject: `Reminder: ${title}`, text: `${title}\n\nSubmission deadline: ${deadline}.${todo ? `\n\n${todo}` : ""}\n\n${footer}`,
          short: `Buildsuite360: bid ${countdown(left)}: ${t.title} (${deadline}).${pending.length ? ` ${pending.length} requirement${pending.length === 1 ? "" : "s"} not ready.` : ""}`.slice(0, 300) }));
        sent++;
      }
    }
    return sent;
  }

  /**
   * The bot asks about requirements that were due and are still to do: on the day ("How far are we with the bank statement?"),
   * then again after 1 and 2 days, then it stops. It asks whoever has a task on the bid (or whoever saved it), once per person per round.
   * A new due time starts a new round. Never at night.
   */
  async function chaseRequirements(nowMs) {
    const hour = kampalaHour(nowMs);
    if (hour < CHASE_FROM || hour >= CHASE_TO) return 0;
    const at = new Date(nowMs).toISOString();
    let asked = 0;
    for (const q of await repo.chaseCandidates(new Date(nowMs - 3 * DAY).toISOString(), at)) {
      const dueMs = Date.parse(q.due_at), k = Math.min(2, Math.floor((nowMs - dueMs) / DAY));
      const message = nudgeMessage(k, { item: q.text, tender: q.tender_title, dueAt: q.due_at }, nowMs);
      for (const u of await repo.tenderOwners(q.tender, q.organization_id, q.created_by)) {
        const row = await repo.insertAuto({ organization_id: q.organization_id, user_id: u.id, source: "requirement", title: `Follow-up: ${q.text}`.slice(0, 200), message, remind_at: at, sent_at: at, tender: q.tender, requirement: q.id, auto_key: `req:${q.id}:${dueMs}:${k}` });
        if (!row) continue;
        await repo.finish(row.id, await deliver(u, { subject: `Follow-up: ${q.text}`.slice(0, 150), text: `${message}\n\nReply from any page: the assistant pops up, or open the bid under Tenders.\n\n${footer}`, short: `Buildsuite360: ${message}`.slice(0, 300) }));
        asked++;
      }
    }
    return asked;
  }

  return {
    /** Checks what the new reminder would be, without saving it (the assistant shows this for confirming). */
    async plan(actor, body) {
      const tender = body.tender ? await resources.get("tenders", body.tender, actor.organization_id).catch(() => null) : null;
      if (body.tender && !tender) throw notFound("tender not found");
      return { ...cleanReminder(body, { nowMs: clock(), tender }), tender_title: tender?.title || null };
    },
    async create(actor, body, source = "you") {
      const { tender_title, ...v } = await this.plan(actor, body);          // eslint-disable-line no-unused-vars
      if ((await repo.countPending(actor.id)) >= MAX_PENDING) throw new ValidationError(`you already have ${MAX_PENDING} reminders waiting: cancel some first`);
      const row = await repo.insert({ ...v, organization_id: actor.organization_id, user_id: actor.id, source });
      await audit.log(actor, { action: "create", entity: "reminders", id: row.id, summary: `reminder for ${v.remind_at}: ${v.title}` });
      return row;
    },
    async cancel(actor, id) {
      const row = await repo.cancel(id, actor.id);
      if (!row) throw notFound("reminder not found, or it has already gone out");
      await audit.log(actor, { action: "update", entity: "reminders", id, summary: `cancelled the reminder: ${row.title}` });
      return row;
    },
    /** What this person sees: reminders waiting, recent ones, and the open bids whose deadlines will remind them. */
    async list(actor) {
      const { pending, past } = await repo.listFor(actor.id);
      const today = kampalaDay(clock()), watching = [];
      if (can(actor, "tenders:read")) {
        for (const t of await resources.list("tenders", { organizationId: actor.organization_id })) {
          if (!["interested", "bidding"].includes(t.status) || !t.deadline) continue;
          const deadline = String(t.deadline).slice(0, 10), left = daysBetween(today, deadline);
          if (left < 0 || left > 60) continue;
          const next = AUTO_DAYS.map((d) => ({ days: d, date: addDays(deadline, -d) })).filter((x) => x.date >= today).sort((a, b) => a.date.localeCompare(b.date))[0] || null;
          watching.push({ id: t.id, title: t.title, deadline, days_left: left, next });
        }
        watching.sort((a, b) => a.deadline.localeCompare(b.deadline));
      }
      return { pending, past, watching: watching.slice(0, 20), auto_days: AUTO_DAYS };
    },

    /** One pass of the timer (nowMs is passed in by tests): send what is due, then the deadline reminders once it is the morning. */
    async tick(nowMs = clock()) {
      const out = { own: 0, deadline: 0, chased: 0 }, iso = new Date(nowMs).toISOString();
      for (const r of await repo.due(iso)) {
        if (!(await repo.claim(r.id, iso))) continue;                            // another pass took it
        try { await sendOwn(r); out.own++; } catch (e) { await repo.finish(r.id, { status: "failed", error: String(e.message).slice(0, 300) }); }
      }
      if (kampalaHour(nowMs) >= config.reminders.hour) out.deadline = await deadlineReminders(nowMs);
      out.chased = await chaseRequirements(nowMs);
      return out;
    },

    /** What the bot should pop up with now: reminders and follow-ups sent to this person that they have not looked at. */
    async inbox(actor) {
      const rows = await repo.inbox(actor.id, new Date(clock() - INBOX_DAYS * DAY).toISOString());
      return rows.map((r) => ({
        id: r.id, source: r.source, message: r.message || r.title, title: r.title, sent_at: r.sent_at,
        tender: r.tender_id ? { id: r.tender_id, title: r.tender_title } : null,
        requirement: r.requirement ? { id: r.requirement, text: r.requirement_text, due_at: r.requirement_due_at } : null,
      }));
    },
    /**
     * The person's answer to a pop-up. seen: noted. done: the requirement is ready (same rights as ticking it on the bid page).
     * later: ask again tomorrow morning (a requirement gets a new due time; a plain reminder comes back in an hour).
     */
    async respond(actor, id, { action } = {}) {
      const r = await repo.get(id, actor.id);
      if (!r || r.status !== "sent") throw notFound("that reminder is not waiting for an answer");
      if (!["seen", "done", "later"].includes(action)) throw new ValidationError("action must be seen, done or later");
      if (r.seen_at) return { ok: true, action, already: true };                // answered already (a double click): do nothing twice
      const nowMs = clock(), at = new Date(nowMs).toISOString();
      if (action === "done") {
        if (!r.requirement) throw new ValidationError("there is nothing to mark ready here");
        await bids.updateRequirement(actor, r.requirement, { status: "done" });
      } else if (action === "later") {
        if (r.requirement) await bids.updateRequirement(actor, r.requirement, { due_at: atKampala(addDays(kampalaDay(nowMs), kampalaHour(nowMs) < 9 ? 0 : 1), 9) });   // 09:00 tomorrow (or today, if it is very early)
        else await repo.insert({ organization_id: actor.organization_id, user_id: actor.id, title: r.title, note: r.note, tender: r.tender, remind_at: new Date(nowMs + 3600000).toISOString(), source: r.source === "deadline" ? "you" : r.source });
      }
      await repo.markSeen(id, actor.id, at);
      return { ok: true, action };
    },
    start() {
      if (!config.reminders.auto || timer) return;
      timer = setInterval(() => this.tick().catch((e) => console.error("reminders:", e.message)), 5 * 60_000);
      timer.unref?.();
      setTimeout(() => this.tick().catch((e) => console.error("reminders:", e.message)), 20_000).unref?.();
    },
    stop() { if (timer) clearInterval(timer); timer = null; },
  };
}
