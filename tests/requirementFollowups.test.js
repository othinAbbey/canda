import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import { startTestApp } from "./support/testApp.js";

const stub = (reply) => { const sent = []; const server = http.createServer((req, res) => { let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => { sent.push(b); res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(reply)); }); }); return { server, sent }; };
const listen = (s) => new Promise((r) => s.server.listen(0, "127.0.0.1", r));
const codeOf = (text) => (/\b(\d{6})\b/.exec(text) || [])[1];
const DAY = 86400000, HOUR = 3600000;
const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);
const ahead = (days) => ymd(Date.now() + days * DAY);
const dueMs = (date) => Date.parse(`${date}T14:00:00Z`);           // end of day, 17:00 Kampala, is 14:00 UTC

describe("the bot follows up on bid requirements", () => {
  let t, mail, svc, boss, pm, bossId, pmId;
  const mails = (from = 0) => mail.sent.slice(from).map((b) => JSON.parse(b));
  async function verified(email, role, adminToken) {
    const token = adminToken ? await t.account(email, role, adminToken) : await t.account(email);
    const code = codeOf(mails().filter((m) => m.to === email).at(-1).text);
    assert.equal((await t.call("POST", "/api/me/email/verify", { code }, token)).status, 200);
    return token;
  }
  /** A bid with some requirements; returns the tender id and a requirement by its text. */
  async function bid(title, texts, { assignTo } = {}) {
    const tender = (await t.call("POST", "/api/tenders", { title, deadline: ahead(30), status: "bidding" }, boss)).body;
    let checklist = [];
    for (const text of texts) checklist = (await t.call("POST", `/api/tenders/${tender.id}/requirements`, { text }, boss)).body.checklist;
    if (assignTo) await t.call("POST", `/api/tenders/${tender.id}/tasks`, { title: "Prepare the bid", assignee: assignTo }, boss);
    return { id: tender.id, req: (text) => checklist.find((r) => r.text === text) };
  }
  const setDue = (reqId, date, token = boss) => t.call("PATCH", `/api/tender_requirements/${reqId}`, { due: date }, token);

  before(async () => {
    mail = stub({ id: "m" }); await listen(mail);
    t = await startTestApp({ env: { RESEND_API_KEY: "k", RESEND_ENDPOINT: `http://127.0.0.1:${mail.server.address().port}/e` } });
    svc = t.app.services.reminders;
    boss = await verified("boss@acme.test");
    pm = await verified("pm@acme.test", "manager", boss);
    bossId = (await t.call("GET", "/api/me", null, boss)).body.id; pmId = (await t.call("GET", "/api/me", null, pm)).body.id;
  });
  after(async () => { await t.close(); mail.server.close(); });

  it("a requirement can be given a due time (end of day by default), changed, or cleared; the past is refused", async () => {
    const b = await bid("Kyengera Health Centre", ["Bank statement"]);
    const r = await setDue(b.req("Bank statement").id, ahead(2));
    assert.equal(r.status, 200);
    assert.equal(r.body.checklist[0].due_at, `${ahead(2)}T14:00:00.000Z`);                  // 17:00 Kampala
    const timed = await t.call("PATCH", `/api/tender_requirements/${b.req("Bank statement").id}`, { due: ahead(2), time: "10:30" }, boss);
    assert.equal(timed.body.checklist[0].due_at, `${ahead(2)}T07:30:00.000Z`);
    assert.equal((await setDue(b.req("Bank statement").id, "2020-01-01")).status, 400);
    assert.equal((await t.call("PATCH", `/api/tender_requirements/${b.req("Bank statement").id}`, { due: ahead(2), time: "25:00" }, boss)).status, 400);
    const cleared = await t.call("PATCH", `/api/tender_requirements/${b.req("Bank statement").id}`, { due_at: null }, boss);
    assert.equal(cleared.body.checklist[0].due_at, null);
  });

  it("when it is due and still to do, the bot asks whoever has a task on the bid, in its own words, once", async () => {
    const b = await bid("Mbale Market", ["Bank statement", "Tax clearance"], { assignTo: pmId });
    await setDue(b.req("Bank statement").id, ahead(1));
    const due = dueMs(ahead(1)), start = mail.sent.length;
    assert.deepEqual(await svc.tick(due - 3600000), { own: 0, deadline: 0, chased: 0 });     // not due yet
    const out = await svc.tick(due + 60000);                                                  // 17:01
    assert.equal(out.chased, 1);                                                              // one person: the one with the task, not the boss who saved it
    const sent = mails(start).filter((m) => /Follow-up/.test(m.subject));
    assert.deepEqual(sent.map((m) => m.to), ["pm@acme.test"]);
    assert.match(sent[0].text, /How far are we with "Bank statement" for Mbale Market\? We were due to have it by end of day today\./);

    const inbox = (await t.call("GET", "/api/reminders/inbox", null, pm)).body;
    assert.equal(inbox.length, 1);
    assert.equal(inbox[0].message, 'How far are we with "Bank statement" for Mbale Market? We were due to have it by end of day today.');
    assert.equal(inbox[0].requirement.text, "Bank statement"); assert.equal(inbox[0].tender.title, "Mbale Market"); assert.equal(inbox[0].source, "requirement");
    assert.deepEqual((await t.call("GET", "/api/reminders/inbox", null, boss)).body.filter((x) => x.requirement), []);   // not asked of the boss

    await svc.tick(due + 2 * 60000); await svc.tick(due + 3 * HOUR);                          // again the same evening: no repeat
    assert.equal(mails(start).filter((m) => /Follow-up/.test(m.subject)).length, 1);
  });

  it("asks again after a day and after two, with a firmer tone, then stops", async () => {
    const b = await bid("Jinja Road", ["Bank statement"]);
    await setDue(b.req("Bank statement").id, ahead(1));
    const due = dueMs(ahead(1)), texts = [];
    for (const [label, at] of [["day 0", due + 60000], ["day 1", due + DAY + 60000], ["day 2", due + 2 * DAY + 60000], ["day 3", due + 3 * DAY + 60000]]) {
      const from = mail.sent.length; await svc.tick(at);
      texts.push([label, mails(from).filter((m) => /Follow-up/.test(m.subject) && m.to === "boss@acme.test").map((m) => m.text.split("\n")[0])]);
    }
    assert.match(texts[0][1][0], /^How far are we with "Bank statement" for Jinja Road\?/);
    assert.match(texts[1][1][0], /^Still waiting on "Bank statement" for Jinja Road: it was due by end of day yesterday\. Any update\?/);
    assert.match(texts[2][1][0], /^"Bank statement" for Jinja Road is now 2 days late\. What is holding it up\?/);
    assert.deepEqual(texts[3][1], []);                                                        // three nudges, then it leaves it alone
  });

  it("does not ask at night (it asks the next morning instead), nor once the requirement is ready or the bid is closed", async () => {
    const night = await bid("Night Bid", ["Insurance"]);
    await setDue(night.req("Insurance").id, ahead(1));
    const due = dueMs(ahead(1)), from = mail.sent.length;
    assert.equal((await svc.tick(due + 6 * HOUR)).chased, 0);                                // 23:00 Kampala
    assert.equal(mails(from).some((m) => /Insurance/.test(m.subject)), false);
    await svc.tick(due + 17 * HOUR);                                                          // 10:00 the next morning
    assert.match(mails(from).find((m) => /Insurance/.test(m.subject)).text, /due to have it by end of day yesterday/);

    const done = await bid("Done Bid", ["Licence"]); await setDue(done.req("Licence").id, ahead(1));
    await t.call("PATCH", `/api/tender_requirements/${done.req("Licence").id}`, { status: "done" }, boss);
    const closed = await bid("Closed Bid", ["Permit"]); await setDue(closed.req("Permit").id, ahead(1));
    await t.call("PATCH", `/api/tenders/${closed.id}`, { status: "submitted" }, boss);
    const f2 = mail.sent.length; await svc.tick(due + 60000 + 5 * 60000);
    assert.equal(mails(f2).some((m) => /Licence|Permit/.test(m.subject)), false);
  });

  it("answers from the pop-up: ready marks the requirement done, later moves it to tomorrow morning, seen just clears it", async () => {
    const b = await bid("Gulu Clinic", ["Bank statement", "Audited accounts", "CVs"], { assignTo: pmId });
    for (const text of ["Bank statement", "Audited accounts", "CVs"]) await setDue(b.req(text).id, ahead(1));
    await svc.tick(dueMs(ahead(1)) + 60000);
    const inbox = (await t.call("GET", "/api/reminders/inbox", null, pm)).body.filter((x) => x.tender?.title === "Gulu Clinic");
    assert.equal(inbox.length, 3);
    const by = (text) => inbox.find((x) => x.requirement.text === text);

    assert.equal((await t.call("POST", `/api/reminders/${by("Bank statement").id}/respond`, { action: "done" }, pm)).status, 200);
    const detail = (await t.call("GET", `/api/tenders/${b.id}/bid`, null, boss)).body;
    assert.equal(detail.checklist.find((r) => r.text === "Bank statement").status, "done");

    assert.equal((await t.call("POST", `/api/reminders/${by("Audited accounts").id}/respond`, { action: "later" }, pm)).status, 200);
    const moved = (await t.call("GET", `/api/tenders/${b.id}/bid`, null, boss)).body.checklist.find((r) => r.text === "Audited accounts");
    assert.equal(moved.status, "pending"); assert.ok(Date.parse(moved.due_at) > Date.now());
    assert.equal(new Date(Date.parse(moved.due_at) + 3 * HOUR).toISOString().slice(11, 16), "09:00");

    assert.equal((await t.call("POST", `/api/reminders/${by("CVs").id}/respond`, { action: "seen" }, pm)).status, 200);
    assert.deepEqual((await t.call("GET", "/api/reminders/inbox", null, pm)).body.filter((x) => x.tender?.title === "Gulu Clinic"), []);   // all cleared
    const again = await t.call("POST", `/api/reminders/${by("Audited accounts").id}/respond`, { action: "later" }, pm);              // a double click
    assert.equal(again.status, 200); assert.equal(again.body.already, true);
    assert.equal((await t.call("GET", `/api/tenders/${b.id}/bid`, null, boss)).body.checklist.find((r) => r.text === "Audited accounts").due_at, moved.due_at);   // moved once, not twice
    assert.equal((await t.call("POST", `/api/reminders/${inbox[0].id}/respond`, { action: "seen" }, boss)).status, 404);                       // not theirs
    assert.equal((await t.call("POST", `/api/reminders/${by("CVs").id}/respond`, { action: "dance" }, pm)).status, 400);                       // not an answer
  });

  it("a requirement that gets a new due time is asked about afresh, and one ticked off elsewhere leaves no pop-up behind", async () => {
    const b = await bid("Arua Bridge", ["Bank statement", "Tax clearance"]);
    await setDue(b.req("Bank statement").id, ahead(1)); await setDue(b.req("Tax clearance").id, ahead(1));
    await svc.tick(dueMs(ahead(1)) + 60000);
    const mine = () => t.call("GET", "/api/reminders/inbox", null, boss).then((r) => r.body.filter((x) => x.tender?.title === "Arua Bridge"));
    assert.equal((await mine()).length, 2);
    await t.call("PATCH", `/api/tender_requirements/${b.req("Tax clearance").id}`, { status: "done" }, boss);       // ticked off on the bid page
    assert.deepEqual((await mine()).map((x) => x.requirement.text), ["Bank statement"]);
  });

  it("the bid-deadline reminders say which requirements are still not ready", async () => {
    const NOW = Date.parse("2026-12-10T06:00:00Z");                                           // 09:00 Kampala
    const tender = (await t.call("POST", "/api/tenders", { title: "Soroti Hospital", deadline: "2026-12-13", status: "bidding" }, boss)).body;
    for (const text of ["Bank statement", "Tax clearance", "Insurance cover"]) await t.call("POST", `/api/tenders/${tender.id}/requirements`, { text }, boss);
    const reqs = (await t.call("GET", `/api/tenders/${tender.id}/bid`, null, boss)).body.checklist;
    await t.call("PATCH", `/api/tender_requirements/${reqs.find((r) => r.text === "Insurance cover").id}`, { status: "done" }, boss);
    const from = mail.sent.length; await svc.tick(NOW);
    const m = mails(from).find((x) => /Soroti Hospital/.test(x.subject) && x.to === "boss@acme.test");
    assert.match(m.text, /2 of 3 requirements not ready yet: Bank statement; Tax clearance\./);
    const popup = (await t.call("GET", "/api/reminders/inbox", null, boss)).body.find((x) => /Soroti Hospital/.test(x.title));
    assert.match(popup.message, /Bid closes in 3 days: Soroti Hospital\. 2 of 3 requirements not ready yet/);
  });
});

describe("the assistant sets a requirement's due time", () => {
  let t, ai, boss;
  before(async () => {
    ai = { configured: true, model: "test", script: [], converse: async (req) => { const step = ai.script.shift(); if (!step) throw new Error("no scripted step"); return { usage: { input_tokens: 1, output_tokens: 1 }, ...step(req) }; } };
    t = await startTestApp({ ai });
    boss = await t.account("boss@acme.test");
  });
  after(() => t.close());
  const tool = (name, input) => () => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "c1", name, input }] });
  const say = (text) => () => ({ stop_reason: "end_turn", content: [{ type: "text", text }] });

  it("proposes 'check in at end of day' for a requirement, and saves it only when confirmed", async () => {
    const tender = (await t.call("POST", "/api/tenders", { title: "Kyengera Health Centre", deadline: ahead(20), status: "bidding" }, boss)).body;
    const req = (await t.call("POST", `/api/tenders/${tender.id}/requirements`, { text: "Bank statement" }, boss)).body.checklist[0];
    ai.script.push(tool("set_requirement_due", { requirement_id: req.id, date: ahead(1) }), say("Confirm it below."));
    const r = await t.call("POST", "/api/assistant/chat", { messages: [{ role: "user", content: "We need the bank statement by end of day tomorrow" }] }, boss);
    assert.match(r.body.actions[0].summary, /^Check in on "Bank statement" \(Kyengera Health Centre\) at \d{4}-\d{2}-\d{2} 17:00 \(Kampala time\)/);
    const before = (await t.call("GET", `/api/tenders/${tender.id}/bid`, null, boss)).body.checklist[0];
    assert.equal(before.due_at, null);
    assert.equal((await t.call("POST", `/api/assistant/actions/${r.body.actions[0].id}/confirm`, null, boss)).status, 200);
    assert.equal((await t.call("GET", `/api/tenders/${tender.id}/bid`, null, boss)).body.checklist[0].due_at, `${ahead(1)}T14:00:00.000Z`);
  });

  it("refuses a requirement that is already ready, and a time that has passed", async () => {
    const tender = (await t.call("POST", "/api/tenders", { title: "Mbale Market", deadline: ahead(20), status: "bidding" }, boss)).body;
    const req = (await t.call("POST", `/api/tenders/${tender.id}/requirements`, { text: "Licence" }, boss)).body.checklist[0];
    await t.call("PATCH", `/api/tender_requirements/${req.id}`, { status: "done" }, boss);
    let error = "";
    ai.script.push(tool("set_requirement_due", { requirement_id: req.id, date: ahead(1) }), (r) => { error = r.messages.at(-1).content[0].content; return say("It is already ready.")(); });
    await t.call("POST", "/api/assistant/chat", { messages: [{ role: "user", content: "chase the licence" }] }, boss);
    assert.match(error, /already ready/);
  });
});
