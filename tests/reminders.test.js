import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import { startTestApp } from "./support/testApp.js";

const stub = (reply) => { const sent = []; const server = http.createServer((req, res) => { let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => { sent.push(b); res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(reply)); }); }); return { server, sent }; };
const listen = (s) => new Promise((r) => s.server.listen(0, "127.0.0.1", r));
const codeOf = (text) => (/\b(\d{6})\b/.exec(text) || [])[1];
const emails = (mail, from = 0) => mail.sent.slice(from).map((b) => JSON.parse(b));

// A fixed "now": 10 Dec 2026, 09:00 in Kampala (06:00 UTC). Reminders are set relative to it by passing it to tick().
const NOW = Date.parse("2026-12-10T06:00:00Z");
const EARLY = Date.parse("2026-12-10T04:00:00Z");           // 07:00 in Kampala: before the morning send hour
const DAY = 86400000, ymd = (ms) => new Date(ms).toISOString().slice(0, 10);
const ahead = (days) => ymd(Date.now() + days * DAY);          // a real date this many days from now (reminders may be set up to a year ahead)

describe("reminders", () => {
  let t, mail, sms, boss, pm, rival, svc;
  async function verified(email, role, adminToken) {
    const token = adminToken ? await t.account(email, role, adminToken) : await t.account(email);
    const code = codeOf(emails(mail).filter((m) => m.to === email).at(-1).text);
    assert.equal((await t.call("POST", "/api/me/email/verify", { code }, token)).status, 200);
    return token;
  }
  before(async () => {
    mail = stub({ id: "m" }); sms = stub({ SMSMessageData: { Recipients: [{ status: "Success" }] } });
    await listen(mail); await listen(sms);
    t = await startTestApp({ env: { RESEND_API_KEY: "k", RESEND_ENDPOINT: `http://127.0.0.1:${mail.server.address().port}/e`, AFRICASTALKING_API_KEY: "k", AFRICASTALKING_USERNAME: "u", AFRICASTALKING_ENDPOINT: `http://127.0.0.1:${sms.server.address().port}/m` } });
    svc = t.app.services.reminders;
    boss = await verified("boss@acme.test");
    pm = await verified("pm@acme.test", "manager", boss);
    rival = await verified("boss@rival.test");
  });
  after(async () => { await t.close(); mail.server.close(); sms.server.close(); });

  it("sets a reminder for a day and time (Kampala), and lists it as waiting", async () => {
    const r = await t.call("POST", "/api/reminders", { title: "Buy bid security", on: ahead(40), time: "09:30" }, boss);
    assert.equal(r.status, 201);
    assert.equal(r.body.remind_at, `${ahead(40)}T06:30:00.000Z`);                // 09:30 in Kampala is 06:30 UTC
    const day = await t.call("POST", "/api/reminders", { title: "Default hour", on: ahead(41) }, boss);
    assert.equal(day.body.remind_at, `${ahead(41)}T05:00:00.000Z`);              // 08:00 in Kampala
    const list = (await t.call("GET", "/api/reminders", null, boss)).body;
    assert.deepEqual(list.pending.map((x) => x.title), ["Buy bid security", "Default hour"]);
    assert.deepEqual((await t.call("GET", "/api/reminders", null, pm)).body.pending, []);        // private to the person
  });

  it("refuses unclear, past or impossible reminders", async () => {
    const bad = (body) => t.call("POST", "/api/reminders", body, boss).then((r) => r.status);
    assert.equal(await bad({ on: ahead(40) }), 400);                         // no title
    assert.equal(await bad({ title: "x" }), 400);                               // no when
    assert.equal(await bad({ title: "x", on: "2020-01-01" }), 400);             // already passed
    assert.equal(await bad({ title: "x", on: ahead(40), time: "25:00" }), 400);
    assert.equal(await bad({ title: "x", on: "18/12/2099" }), 400);
    assert.equal(await bad({ title: "x", tender: "nope", days_before: 3 }), 404);
    assert.equal(await bad({ title: "x", on: "2999-01-01" }), 400);             // more than a year ahead
  });

  it("counts back from a tender's deadline, and needs a deadline to do it", async () => {
    const tender = (await t.call("POST", "/api/tenders", { title: "Kyengera Health Centre", deadline: ahead(60), status: "interested" }, boss)).body;
    const r = await t.call("POST", "/api/reminders", { tender: tender.id, days_before: 3 }, boss);
    assert.equal(r.status, 201);
    assert.equal(r.body.remind_at, `${ymd(Date.now() + 57 * DAY)}T05:00:00.000Z`);   // three days before the deadline, 08:00 Kampala
    assert.match(r.body.title, /Kyengera Health Centre.*closes in 3 days/);
    const none = (await t.call("POST", "/api/tenders", { title: "No deadline yet", status: "interested" }, boss)).body;
    assert.equal((await t.call("POST", "/api/reminders", { tender: none.id, days_before: 3 }, boss)).status, 400);
    assert.equal((await t.call("POST", "/api/reminders", { tender: tender.id, days_before: 3 }, rival)).status, 404);   // another company's tender
  });

  it("sends a reminder when its time comes, once, to a verified email; a cancelled one never goes", async () => {
    const mine = (await t.call("POST", "/api/reminders", { title: "Call the client", remind_at: new Date(Date.now() + 20 * DAY).toISOString() }, boss)).body;
    const cancelled = (await t.call("POST", "/api/reminders", { title: "Not wanted", remind_at: new Date(Date.now() + 20 * DAY).toISOString() }, boss)).body;
    assert.equal((await t.call("DELETE", `/api/reminders/${cancelled.id}`, null, boss)).status, 200);
    const before = mail.sent.length, later = Date.now() + 20 * DAY + 3600000;
    assert.deepEqual(await svc.tick(Date.now() + 19 * DAY), { own: 0, deadline: 0, chased: 0 });                  // too early
    await svc.tick(later);
    const sent = emails(mail, before).filter((m) => /Call the client/.test(m.subject));
    assert.equal(sent.length, 1); assert.equal(sent[0].to, "boss@acme.test");
    assert.equal(emails(mail, before).some((m) => /Not wanted/.test(m.subject)), false);
    await svc.tick(later + 3600000);                                                                                    // nothing more the next time
    assert.equal(emails(mail, before).filter((m) => /Call the client/.test(m.subject)).length, 1);
    const past = (await t.call("GET", "/api/reminders", null, boss)).body.past;
    assert.equal(past.find((x) => x.id === mine.id).status, "sent"); assert.equal(past.find((x) => x.id === mine.id).channels, "email");
    assert.equal(past.find((x) => x.id === cancelled.id).status, "cancelled");
    assert.equal((await t.call("DELETE", `/api/reminders/${mine.id}`, null, boss)).status, 404);                       // too late to cancel
    assert.equal((await t.call("DELETE", `/api/reminders/${mine.id}`, null, pm)).status, 404);                         // and not theirs
  });

  it("texts only people who asked for it and have a verified phone; others still see it in the app", async () => {
    const token = await verified("sms@acme.test", "manager", boss);
    assert.equal((await t.call("PATCH", "/api/me/notifications", { remind_sms: true }, token)).status, 400);           // no verified phone yet
    await t.call("POST", "/api/me/phone", { phone: "+256700000123" }, token);
    const code = codeOf(JSON.parse(JSON.stringify(sms.sent.at(-1))).replace(/.*message=/, "") && decodeURIComponent(sms.sent.at(-1).split("message=")[1]));
    assert.equal((await t.call("POST", "/api/me/phone/verify", { code }, token)).status, 200);
    const prefs = await t.call("PATCH", "/api/me/notifications", { remind_sms: true }, token);
    assert.equal(prefs.status, 200); assert.equal(prefs.body.remind_sms, true); assert.equal(prefs.body.notify_subcontracts, false);   // the other choices are untouched (and nothing starts pre-ticked)
    await t.call("POST", "/api/reminders", { title: "Site visit", remind_at: new Date(Date.now() + 30 * DAY).toISOString() }, token);
    const texts = sms.sent.length;
    await svc.tick(Date.now() + 30 * DAY + 3600000);
    assert.equal(sms.sent.length, texts + 1);
    assert.match(new URLSearchParams(sms.sent.at(-1)).get("message"), /Buildsuite360 reminder: Site visit/);
    const row = (await t.call("GET", "/api/reminders", null, token)).body.past.find((x) => x.title === "Site visit");
    assert.equal(row.channels, "email,sms");

    // someone with email reminders off and no phone: nothing is sent, but it is on their page
    const quiet = await verified("quiet@acme.test", "manager", boss);
    await t.call("PATCH", "/api/me/notifications", { remind_email: false }, quiet);
    await t.call("POST", "/api/reminders", { title: "Quiet one", remind_at: new Date(Date.now() + 31 * DAY).toISOString() }, quiet);
    const mails = mail.sent.length;
    await svc.tick(Date.now() + 31 * DAY + 3600000);
    assert.equal(mail.sent.length, mails);
    assert.equal((await t.call("GET", "/api/reminders", null, quiet)).body.past.find((x) => x.title === "Quiet one").channels, "app");
  });

  describe("automatic bid-deadline reminders", () => {
    let tender, assigned, other;
    before(async () => {
      other = await verified("other@rival2.test");
      tender = (await t.call("POST", "/api/tenders", { title: "Mbale Market Rehabilitation", deadline: "2026-12-13", status: "bidding" }, boss)).body;      // 3 days after NOW
      const pmId = (await t.call("GET", "/api/me", null, pm)).body.id;
      assigned = (await t.call("POST", `/api/tenders/${tender.id}/tasks`, { title: "Prepare the bid", assignee: pmId }, boss)).status;
    });
    const bids = (from) => emails(mail, from).filter((m) => /Mbale Market/.test(m.subject));

    it("waits for the morning, then reminds the person who saved it and the person with a task on it, once each", async () => {
      assert.equal(assigned, 201);
      const start = mail.sent.length;
      await svc.tick(EARLY);
      assert.equal(bids(start).length, 0);                                    // 07:00: not yet
      await svc.tick(NOW);
      const got = bids(start);
      assert.deepEqual(got.map((m) => m.to).sort(), ["boss@acme.test", "pm@acme.test"]);
      assert.match(got[0].subject, /Bid closes in 3 days: Mbale Market Rehabilitation/);
      await svc.tick(NOW + 3600000); await svc.tick(NOW + 7200000);           // later the same morning: no repeats
      assert.equal(bids(start).length, 2);
      assert.equal(emails(mail, start).some((m) => m.to === "boss@rival.test" || m.to === "other@rival2.test"), false);   // other companies never
      assert.equal((await t.call("GET", "/api/reminders", null, boss)).body.past.some((x) => x.source === "deadline" && /Mbale Market/.test(x.title)), true);
    });

    it("reminds again at 1 day and on the day, but not on in-between days, nor after the bid is submitted", async () => {
      const day = (d) => Date.parse(`${d}T06:00:00Z`), start = mail.sent.length;
      await svc.tick(day("2026-12-11"));                                      // 2 days left: no
      assert.equal(bids(start).length, 0);
      await svc.tick(day("2026-12-12"));                                      // 1 day left
      assert.deepEqual(bids(start).map((m) => /closes tomorrow/.test(m.subject)), [true, true]);
      await svc.tick(day("2026-12-13"));                                      // the day
      assert.equal(bids(start).filter((m) => /closes TODAY/.test(m.subject)).length, 2);
      await t.call("PATCH", `/api/tenders/${tender.id}`, { status: "submitted" }, boss);
      const done = mail.sent.length;
      await svc.tick(day("2026-12-13") + 3600000);
      assert.equal(bids(done).length, 0);
    });
  });

  it("lists the open bids that will remind you, with the next reminder date", async () => {
    await t.call("POST", "/api/tenders", { title: "Jinja Road Works", deadline: new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10), status: "interested" }, boss);
    const watching = (await t.call("GET", "/api/reminders", null, boss)).body.watching;
    const jinja = watching.find((w) => w.title === "Jinja Road Works");
    assert.ok(jinja); assert.equal(jinja.days_left >= 9, true); assert.ok([7, 3, 1, 0].includes(jinja.next.days));
    assert.equal(watching.some((w) => w.title === "Mbale Market Rehabilitation"), false);        // submitted: no longer watched
  });
});

describe("the assistant sets reminders", () => {
  let t, ai, boss;
  before(async () => {
    ai = { configured: true, model: "test", script: [], converse: async (req) => { const step = ai.script.shift(); if (!step) throw new Error("no scripted step"); return { usage: { input_tokens: 1, output_tokens: 1 }, ...step(req) }; } };
    t = await startTestApp({ ai });
    boss = await t.account("boss@acme.test");
  });
  after(() => t.close());
  const tool = (name, input) => () => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "c1", name, input }] });
  const say = (text) => () => ({ stop_reason: "end_turn", content: [{ type: "text", text }] });
  const ask = (text) => t.call("POST", "/api/assistant/chat", { messages: [{ role: "user", content: text }] }, boss);

  it("proposes a reminder from a tender's deadline, and saves it only when confirmed", async () => {
    const deadline = new Date(Date.now() + 12 * 86400000).toISOString().slice(0, 10);
    await t.call("POST", "/api/tenders", { title: "Kyengera Health Centre", deadline, status: "interested" }, boss);
    ai.script.push(tool("set_reminder", { tender: "kyengera", days_before: 3 }), say("I can set that: confirm it below."));
    const r = await ask("Remind me 3 days before the Kyengera bid closes");
    assert.equal(r.status, 200);
    assert.equal(r.body.actions.length, 1);
    assert.match(r.body.actions[0].summary, /Remind you on \d{4}-\d{2}-\d{2} 08:00 \(Kampala time\).*Kyengera Health Centre/);
    assert.deepEqual((await t.call("GET", "/api/reminders", null, boss)).body.pending, []);          // nothing saved yet
    assert.equal((await t.call("POST", `/api/assistant/actions/${r.body.actions[0].id}/confirm`, null, boss)).status, 200);
    const pending = (await t.call("GET", "/api/reminders", null, boss)).body.pending;
    assert.equal(pending.length, 1); assert.equal(pending[0].source, "assistant"); assert.equal(pending[0].tender_title, "Kyengera Health Centre");
  });

  it("can cancel a waiting reminder, and refuses a date that has passed", async () => {
    const id = (await t.call("GET", "/api/reminders", null, boss)).body.pending[0].id;
    ai.script.push(tool("cancel_reminder", { reminder_id: id }), say("Cancel it below."));
    const r = await ask("Cancel that reminder");
    assert.match(r.body.actions[0].summary, /^Cancel the reminder/);
    await t.call("POST", `/api/assistant/actions/${r.body.actions[0].id}/confirm`, null, boss);
    assert.deepEqual((await t.call("GET", "/api/reminders", null, boss)).body.pending, []);
    let toolError = "";
    ai.script.push(tool("set_reminder", { title: "Too late", on: "2020-01-01" }), (req) => { toolError = req.messages.at(-1).content[0].content; return say("That date has passed.")(); });
    await ask("Remind me on 1 Jan 2020");
    assert.match(toolError, /already passed/);
  });
});
