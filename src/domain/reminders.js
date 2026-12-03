import { ValidationError } from "../errors.js";

/**
 * Rules for reminders. Pure: no database, no clock of its own (the time is passed in).
 * Everything a person means by a day or an hour is Kampala time (UTC+3, no daylight saving).
 */
export const AUTO_DAYS = [7, 3, 1, 0];            // bid-deadline reminders: this many days before it closes, and on the day
export const SEND_HOUR = 8;                        // the usual hour (Kampala) for day-based reminders
const OFFSET = 3 * 3600000;
const DAY = 86400000, DATE = /^\d{4}-\d{2}-\d{2}$/;

export const kampalaDay = (ms) => new Date(ms + OFFSET).toISOString().slice(0, 10);
export const kampalaHour = (ms) => new Date(ms + OFFSET).getUTCHours();
export const addDays = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / DAY);
/** The moment (an ISO time in UTC) that a Kampala date, hour and minute is. */
export const atKampala = (date, hour = SEND_HOUR, minute = 0) => new Date(Date.parse(`${date}T00:00:00Z`) + hour * 3600000 + minute * 60000 - OFFSET).toISOString();

const text = (v, label, max, required = false) => {
  const s = v === undefined || v === null ? "" : String(v).replace(/\s+/g, " ").trim();
  if (required && !s) throw new ValidationError(`${label} is required`);
  if (s.length > max) throw new ValidationError(`${label} is too long (${max} characters)`);
  return s || null;
};
export const countdown = (days) => (days <= 0 ? "closes TODAY" : days === 1 ? "closes tomorrow" : `closes in ${days} days`);

/**
 * A new reminder from what the person (or the assistant) asked for. Exactly one way to say when:
 *   on (YYYY-MM-DD) with optional time (HH:MM, default 08:00)      a day and time
 *   remind_at                                                      an exact moment (ISO)
 *   tender + days_before                                           that many days before the tender's deadline (08:00, or `time`)
 * `tender` is the tender row (found by the service), needed only for the third way.
 */
export function cleanReminder(body = {}, { nowMs, tender = null } = {}) {
  const time = body.time === undefined || body.time === null || body.time === "" ? null : /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(body.time).trim());
  if (body.time && !time) throw new ValidationError("the time must look like 08:30 (Kampala time)");
  const [h, m] = time ? [Number(time[1]), Number(time[2])] : [SEND_HOUR, 0];
  let at;
  if (body.days_before !== undefined && body.days_before !== null && body.days_before !== "") {
    const n = Number(body.days_before);
    if (!Number.isInteger(n) || n < 0 || n > 120) throw new ValidationError("days before must be a whole number from 0 to 120");
    if (!tender) throw new ValidationError("say which tender this is about");
    if (!tender.deadline) throw new ValidationError(`"${tender.title}" has no deadline to count back from`);
    at = atKampala(addDays(String(tender.deadline).slice(0, 10), -n), h, m);
  } else if (body.on) {
    if (!DATE.test(String(body.on))) throw new ValidationError("the date must look like 2026-12-20");
    at = atKampala(String(body.on), h, m);
  } else if (body.remind_at) {
    const t = Date.parse(body.remind_at);
    if (Number.isNaN(t)) throw new ValidationError("remind_at is not a valid time");
    at = new Date(t).toISOString();
  } else throw new ValidationError("say when: a date, or a number of days before the tender's deadline");
  if (Date.parse(at) <= nowMs) throw new ValidationError("that time has already passed");
  if (Date.parse(at) > nowMs + 366 * DAY) throw new ValidationError("reminders can be set up to a year ahead");
  const title = text(body.title, "The reminder", 200, !tender) || `Bid for "${tender.title}"${tender.deadline ? ` ${countdown(daysBetween(kampalaDay(Date.parse(at)), String(tender.deadline).slice(0, 10)))}` : ""}`;
  return { title, note: text(body.note, "The note", 500), remind_at: at, tender: tender?.id || null };
}

// ---- following up on bid requirements ----------------------------------------------------------------------------------------
export const END_OF_DAY = 17;                      // "by end of day" means 17:00 Kampala time
const truthy = (v) => v === true || v === 1;
const hhmm = (ms) => new Date(ms + OFFSET).toISOString().slice(11, 16);
const dayWords = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
const short = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 3)}...` : String(s));

/**
 * When a requirement should be ready, from what was asked: `due` (a date) with an optional `time` (default end of day, 17:00),
 * or an exact `due_at`. `due_at: null` (or "") clears it. Returns an ISO time, or null to clear.
 */
export function cleanDue(body = {}, nowMs) {
  if ("due_at" in body && (body.due_at === null || body.due_at === "")) return null;
  let at;
  if (body.due) {
    if (!DATE.test(String(body.due))) throw new ValidationError("the date must look like 2026-12-20");
    const t = body.time ? /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(body.time).trim()) : null;
    if (body.time && !t) throw new ValidationError("the time must look like 15:30 (Kampala time)");
    at = atKampala(String(body.due), t ? Number(t[1]) : END_OF_DAY, t ? Number(t[2]) : 0);
  } else if (body.due_at) {
    const ms = Date.parse(body.due_at);
    if (Number.isNaN(ms)) throw new ValidationError("due_at is not a valid time");
    at = new Date(ms).toISOString();
  } else throw new ValidationError("say when it is due");
  if (Date.parse(at) <= nowMs) throw new ValidationError("that time has already passed");
  if (Date.parse(at) > nowMs + 366 * DAY) throw new ValidationError("a requirement can be due up to a year ahead");
  return at;
}

/** A due time in words, as seen from now: "by end of day today", "by 15:30 yesterday", "by end of day on Fri 5 Dec". */
export function dueWords(dueIso, nowMs) {
  const ms = Date.parse(dueIso), ago = daysBetween(kampalaDay(ms), kampalaDay(nowMs));
  const clock = hhmm(ms) === `${END_OF_DAY}:00` ? "end of day" : hhmm(ms);
  return `by ${clock} ${ago === 0 ? "today" : ago === 1 ? "yesterday" : `on ${dayWords(kampalaDay(ms))}`}`;
}

/** What the bot says when a requirement has passed its time and is still to do. k = how many whole days late (0 on the day). */
export function nudgeMessage(k, { item, tender, dueAt }, nowMs) {
  const what = `"${short(item, 120)}" for ${short(tender, 80)}`;
  if (k <= 0) return `How far are we with ${what}? We were due to have it ${dueWords(dueAt, nowMs)}.`;
  if (k === 1) return `Still waiting on ${what}: it was due ${dueWords(dueAt, nowMs)}. Any update?`;
  return `${what} is now ${k} days late. What is holding it up?`;
}

/** The requirements not ready yet, as a sentence for a deadline reminder. `pending` are the open ones (mandatory first), `total` all of them. */
export function outstandingLine(pending, total) {
  if (!total) return "";
  if (!pending.length) return "Every requirement on the checklist is ready.";
  const names = pending.slice(0, 4).map((r) => `${short(r.text, 70)}${truthy(r.mandatory) ? " (mandatory)" : ""}`), more = pending.length - names.length;
  return `${pending.length} of ${total} requirement${total === 1 ? "" : "s"} not ready yet: ${names.join("; ")}${more > 0 ? `; and ${more} more` : ""}.`;
}
