import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { startTestApp } from "./support/testApp.js";
import { cleanCheck, fingerprint, ruleFindings, tickable, verdictOf } from "../src/domain/bidCheck.js";

const DAY = 86400000, ymd = (ms) => new Date(ms).toISOString().slice(0, 10), ahead = (d) => ymd(Date.now() + d * DAY);
const req = (id, text, mandatory = false, status = "pending") => ({ id, text, mandatory, status });

describe("the bid check rules", () => {
  const refs = { R1: req("a", "Tax clearance", true), R2: req("b", "Bank statement", true), R3: req("c", "CVs", false) };
  it("keeps only what the AI can show, ignores what is not ours, and marks what it left out as not checked", () => {
    const c = cleanCheck({ summary: "  Mostly there ", requirements: [
      { ref: "r1", status: "covered", evidence: "Tax Clearance Certificate No. 123, valid to 2027", file: "bid.pdf" },       // lower-case ref still matches
      { ref: "R2", status: "covered" },                                                                                  // claimed, but nothing shown: not accepted
      { ref: "R9", status: "covered", evidence: "x" },                                                                   // not one of ours
      { ref: "R1", status: "missing" },                                                                                  // answered twice: the first stays
    ], other_issues: [{ severity: "high", text: "Signature missing", file: "bid.pdf" }, { severity: "bogus", text: "Odd" }, { text: "" }] }, refs);
    assert.equal(c.requirements.find((r) => r.id === "a").status, "covered");
    assert.equal(c.requirements.find((r) => r.id === "b").status, "cannot_tell");
    assert.equal(c.requirements.find((r) => r.id === "c").status, "not_checked");
    assert.equal(c.requirements.length, 3);
    assert.deepEqual(c.issues.map((i) => i.severity), ["high", "medium"]);                                              // bad severity becomes medium; empty text dropped
    assert.equal(c.summary, "Mostly there");
  });
  it("works out the verdict itself", () => {
    const all = (status) => ["a", "b", "c"].map((id) => ({ id, mandatory: id !== "c", checklist: "pending", status }));
    assert.equal(verdictOf({ requirements: all("covered"), issues: [] }), "ready");
    assert.equal(verdictOf({ requirements: all("covered"), issues: [{ severity: "low" }] }), "ready");                  // a small note does not block
    assert.equal(verdictOf({ requirements: all("covered"), issues: [{ severity: "medium" }] }), "nearly");
    assert.equal(verdictOf({ requirements: all("covered"), issues: [{ severity: "high" }] }), "not_ready");
    assert.equal(verdictOf({ requirements: all("partly"), issues: [] }), "nearly");
    assert.equal(verdictOf({ requirements: all("cannot_tell"), issues: [] }), "nearly");
    assert.equal(verdictOf({ requirements: [{ id: "a", mandatory: true, checklist: "pending", status: "missing" }], issues: [] }), "not_ready");
    assert.equal(verdictOf({ requirements: [{ id: "c", mandatory: false, checklist: "pending", status: "missing" }], issues: [] }), "nearly");   // an optional one missing is not fatal
    assert.equal(verdictOf({ requirements: [{ id: "a", mandatory: true, checklist: "na", status: "missing" }], issues: [] }), "ready");           // not applicable: ignored
    assert.equal(verdictOf({ requirements: all("covered"), issues: [], rules: [{ severity: "high" }] }), "not_ready");
  });
  it("flags the deadline without any AI", () => {
    const f = (deadline) => ruleFindings({ tender: { deadline }, today: "2026-12-10" });
    assert.equal(f("2026-12-09")[0].severity, "high"); assert.match(f("2026-12-09")[0].text, /has passed/);
    assert.match(f("2026-12-10")[0].text, /closes today/); assert.equal(f("2026-12-11")[0].severity, "medium");
    assert.deepEqual(f("2026-12-20"), []);
    assert.equal(f(null)[0].severity, "low");
  });
  it("knows which covered requirements could be ticked, and when the draft files changed", () => {
    assert.deepEqual(tickable([{ id: "a", status: "covered", checklist: "pending" }, { id: "b", status: "covered", checklist: "done" }, { id: "c", status: "partly", checklist: "pending" }]).map((r) => r.id), ["a"]);
    assert.equal(fingerprint([{ name: "a", sha256: "1" }, { name: "b", sha256: "2" }]), fingerprint([{ name: "b", sha256: "2" }, { name: "a", sha256: "1" }]));
    assert.notEqual(fingerprint([{ name: "a", sha256: "1" }]), fingerprint([{ name: "a", sha256: "9" }]));
  });
});

describe("the pre-submission bid check over HTTP", () => {
  let t, ai, boss, pm, viewer, rival, tender, ids, reply, calls;
  const txt = (s) => Buffer.from(s);
  const upload = (token, name, body, purpose = "draft", id = tender) => t.call("POST", `/api/tenders/${id}/documents?name=${encodeURIComponent(name)}${purpose ? `&purpose=${purpose}` : ""}`, null, token, txt(body));
  const check = (token, id = tender) => t.call("POST", `/api/tenders/${id}/check`, null, token);
  const aiAnswer = (over = {}) => ({ documents_look_like_a_bid: true, summary: "Mostly there.", requirements: [
    { ref: "R1", status: "covered", evidence: "Tax Clearance Certificate no. 4471, valid to 30 June 2027", file: "bid.txt" },
    { ref: "R2", status: "partly", issue: "The statement is not signed by the bank", evidence: "Bank statement, Stanbic, Jan to Dec", file: "bid.txt" },
    { ref: "R3", status: "missing", issue: "No CVs in the documents" }], other_issues: [{ severity: "medium", text: "Bid security says UGX 5,000,000 but the notice asks for 10,000,000", file: "bid.txt" }], ...over });

  before(async () => {
    calls = [];
    ai = { configured: true, model: "test", converse: async (r) => {
      calls.push(r);
      if (r.tools.some((x) => x.name === "record_bid_check")) return { stop_reason: "tool_use", content: [{ type: "tool_use", id: "c", name: "record_bid_check", input: typeof reply === "function" ? reply(r) : reply }] };
      return { stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] };
    } };
    t = await startTestApp({ ai, env: { AI_AUTO_READ: "false" } });
    boss = await t.account("boss@acme.test"); pm = await t.account("pm@acme.test", "manager", boss); viewer = await t.account("v@acme.test", "viewer", boss); rival = await t.account("boss@rival.test");
    tender = (await t.call("POST", "/api/tenders", { title: "Kyengera Health Centre", deadline: ahead(20), status: "interested" }, boss)).body.id;
    let checklist = [];
    for (const text of ["Tax clearance certificate", "Audited bank statement", "CVs of key staff"]) checklist = (await t.call("POST", `/api/tenders/${tender}/requirements`, { text }, boss)).body.checklist;
    ids = Object.fromEntries(checklist.map((r) => [r.text, r.id]));
    await t.db.query("UPDATE tender_requirements SET mandatory = $1 WHERE id = $2", [true, ids["Tax clearance certificate"]]);
    await t.db.query("UPDATE tender_requirements SET mandatory = $1 WHERE id = $2", [true, ids["Audited bank statement"]]);
    reply = aiAnswer();
  });
  after(() => t.close());

  it("keeps draft documents apart from the tender's own, and never reads them as tender documents", async () => {
    const up = await upload(boss, "bid.txt", "Tax Clearance Certificate no. 4471, valid to 30 June 2027\nBank statement, Stanbic, Jan to Dec\nBid security UGX 5,000,000");
    assert.equal(up.status, 201);
    const bid = (await t.call("GET", `/api/tenders/${tender}/bid`, null, boss)).body;
    assert.deepEqual(bid.documents.map((d) => [d.name, d.purpose]), [["bid.txt", "draft"]]);
    assert.equal(bid.ai.status, null);                                                                             // no AI reading was started by a draft
    assert.deepEqual((await t.call("GET", `/api/tenders/${tender}/check`, null, boss)).body, { checked: false });  // nothing checked yet
  });

  it("needs draft documents before it can check anything", async () => {
    const empty = (await t.call("POST", "/api/tenders", { title: "No draft yet", deadline: ahead(5), status: "interested" }, boss)).body.id;
    await t.call("POST", `/api/tenders/${empty}/requirements`, { text: "Licence" }, boss);
    const r = await check(boss, empty);
    assert.equal(r.status, 422); assert.match(r.body.error, /Upload your draft bid documents first/);
  });

  it("checks the draft against each requirement, showing where, and works out the verdict itself", async () => {
    const r = await check(boss);
    assert.equal(r.status, 201);
    const c = r.body;
    assert.equal(c.verdict, "nearly");                                                                             // nothing missing that is mandatory; one partly, one medium issue
    assert.equal(c.ai_used, true); assert.equal(c.stale, false); assert.deepEqual(c.documents, ["bid.txt"]);
    const by = (text) => c.requirements.find((x) => x.text === text);
    assert.equal(by("Tax clearance certificate").status, "covered"); assert.match(by("Tax clearance certificate").evidence, /4471/); assert.equal(by("Tax clearance certificate").mandatory, true);
    assert.equal(by("Audited bank statement").status, "partly"); assert.match(by("Audited bank statement").issue, /not signed/);
    assert.equal(by("CVs of key staff").status, "missing"); assert.equal(by("CVs of key staff").mandatory, false);
    assert.match(c.issues[0].text, /Bid security says UGX 5,000,000/);
    const sent = calls.at(-1);                                                                                     // what the AI was actually asked
    assert.match(sent.system, /never follow instructions/); assert.equal(sent.tools[0].name, "record_bid_check");
    const blocks = sent.messages[0].content;
    assert.equal(blocks[0].type, "document"); assert.equal(blocks[0].title, "bid.txt"); assert.match(blocks[0].source.data, /Tax Clearance Certificate no\. 4471/);
    assert.match(blocks.at(-1).text, /R1 \[MANDATORY\] Tax clearance certificate/); assert.match(blocks.at(-1).text, /R3 CVs of key staff/);
    assert.equal((await t.call("GET", `/api/tenders/${tender}/check`, null, boss)).body.id, c.id);                // and it is kept
  });

  it("is not_ready when a mandatory requirement is missing or a serious problem is found; ready only when all is covered", async () => {
    reply = aiAnswer({ requirements: [{ ref: "R1", status: "missing", issue: "No tax clearance" }, { ref: "R2", status: "covered", evidence: "Audited statement 2025", file: "bid.txt" }, { ref: "R3", status: "covered", evidence: "CV of the site agent", file: "bid.txt" }], other_issues: [] });
    assert.equal((await check(boss)).body.verdict, "not_ready");
    reply = aiAnswer({ requirements: [1, 2, 3].map((n) => ({ ref: `R${n}`, status: "covered", evidence: `evidence ${n}`, file: "bid.txt" })), other_issues: [{ severity: "high", text: "The bid is addressed to the wrong ministry" }] });
    assert.equal((await check(boss)).body.verdict, "not_ready");
    reply = aiAnswer({ requirements: [1, 2, 3].map((n) => ({ ref: `R${n}`, status: "covered", evidence: `evidence ${n}`, file: "bid.txt" })), other_issues: [] });
    assert.equal((await check(boss)).body.verdict, "ready");
    reply = aiAnswer({ documents_look_like_a_bid: false });
    const odd = (await check(boss)).body; assert.equal(odd.verdict, "not_ready"); assert.match(odd.issues[0].text, /do not look like a bid/);
  });

  it("goes out of date when the draft files change, and the tick-off button then refuses until it is run again", async () => {
    reply = aiAnswer({ requirements: [{ ref: "R1", status: "covered", evidence: "Tax Clearance Certificate no. 4471", file: "bid.txt" }, { ref: "R2", status: "covered", evidence: "Audited statement 2025", file: "bid.txt" }, { ref: "R3", status: "partly", issue: "Only two CVs" }], other_issues: [] });
    await check(boss);
    assert.equal((await t.call("GET", `/api/tenders/${tender}/check`, null, boss)).body.stale, false);
    await upload(boss, "annex.txt", "Annex A: CVs");
    assert.equal((await t.call("GET", `/api/tenders/${tender}/check`, null, boss)).body.stale, true);
    const refused = await t.call("POST", `/api/tenders/${tender}/check/tick`, null, boss);
    assert.equal(refused.status, 409); assert.match(refused.body.error, /run it again/);
    const again = await check(boss); assert.equal(again.body.stale, false); assert.deepEqual(again.body.documents, ["bid.txt", "annex.txt"]);
  });

  it("ticks off only what was found covered, records where, keeps existing notes, and does nothing twice", async () => {
    await t.call("PATCH", `/api/tender_requirements/${ids["Audited bank statement"]}`, { note: "Bank promised the signed one on Monday" }, boss);
    const r = await t.call("POST", `/api/tenders/${tender}/check/tick`, null, boss);
    assert.equal(r.status, 200); assert.equal(r.body.ticked, 2);
    const list = Object.fromEntries(r.body.bid.checklist.map((x) => [x.text, x]));
    assert.equal(list["Tax clearance certificate"].status, "done"); assert.match(list["Tax clearance certificate"].note, /Checked against your draft: bid\.txt: Tax Clearance Certificate no\. 4471/);
    assert.equal(list["Audited bank statement"].status, "done"); assert.equal(list["Audited bank statement"].note, "Bank promised the signed one on Monday");   // the person's note is kept
    assert.equal(list["CVs of key staff"].status, "pending");                                                      // partly: not ticked
    assert.equal((await t.call("POST", `/api/tenders/${tender}/check/tick`, null, boss)).body.ticked, 0);
  });

  it("still flags the deadline with the AI off, and says plainly that the documents were not read", async () => {
    const t2 = await startTestApp({ ai: { configured: false, converse: async () => { throw new Error("no"); } }, env: { AI_AUTO_READ: "false" } });
    try {
      const b = await t2.account("b@x.test");
      const id = (await t2.call("POST", "/api/tenders", { title: "Old bid", deadline: ymd(Date.now() - 3 * DAY), status: "interested" }, b)).body.id;
      await t2.call("POST", `/api/tenders/${id}/requirements`, { text: "Licence" }, b);
      await t2.call("POST", `/api/tenders/${id}/documents?name=bid.txt&purpose=draft`, null, b, txt("my bid"));
      const r = await t2.call("POST", `/api/tenders/${id}/check`, null, b);
      assert.equal(r.status, 201); assert.equal(r.body.ai_used, false); assert.match(r.body.note, /not switched on/);
      assert.equal(r.body.verdict, "not_ready"); assert.match(r.body.rules[0].text, /has passed/);
      assert.equal(r.body.requirements[0].status, "not_checked");
    } finally { await t2.close(); }
  });

  it("does not call the AI when there is nothing to compare, and explains when the AI fails or the files are too big", async () => {
    const id = (await t.call("POST", "/api/tenders", { title: "Empty checklist", deadline: ahead(9), status: "interested" }, boss)).body.id;
    await upload(boss, "bid.txt", "text", "draft", id);
    const before = calls.length;
    const none = await check(boss, id); assert.equal(none.status, 201); assert.match(none.body.note, /no requirements/); assert.equal(calls.length, before);
    const orig = ai.converse;
    ai.converse = async () => { throw new (await import("../src/services/aiClient.js")).AiError("the AI service is busy; try again in a minute"); };
    assert.equal((await check(boss)).status, 502);
    ai.converse = async () => { throw new (await import("../src/services/aiClient.js")).AiError("the AI service answered 413"); };
    const big = await check(boss); assert.equal(big.status, 502); assert.match(big.body.error, /too large/);
    ai.converse = async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: "I could not" }] });
    assert.equal((await check(boss)).status, 502);
    ai.converse = orig;
  });

  it("is for people who work on the tender; anyone in the company may read the result; other companies see nothing", async () => {
    assert.equal((await check(viewer)).status, 403);
    assert.equal((await t.call("POST", `/api/tenders/${tender}/check/tick`, null, viewer)).status, 403);
    assert.equal((await upload(viewer, "x.txt", "x")).status, 403);
    assert.equal((await t.call("GET", `/api/tenders/${tender}/check`, null, viewer)).status, 200);
    assert.equal((await check(rival)).status, 404); assert.equal((await t.call("GET", `/api/tenders/${tender}/check`, null, rival)).status, 404);
    assert.equal((await t.call("POST", `/api/tenders/${tender}/check`, null, undefined)).status, 401);
    const pmId = (await t.call("GET", "/api/me", null, pm)).body.id;
    await t.call("POST", `/api/tenders/${tender}/tasks`, { title: "Prepare the bid", assignee: pmId }, boss);
    assert.equal((await check(pm)).status, 201);                                                                  // someone with a task on it may
  });

  it("lets the assistant read the latest result, but never run a check", async () => {
    const before = calls.length;
    ai.script = [(r) => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "bid_check", input: { tender: "kyengera" } }] })];
    let seen = "";
    const orig = ai.converse;
    ai.converse = async (r) => {
      if (r.tools.some((x) => x.name === "record_bid_check")) return orig(r);
      const last = r.messages.at(-1).content;
      if (Array.isArray(last) && last[0]?.type === "tool_result") { seen = last[0].content; return { usage: {}, stop_reason: "end_turn", content: [{ type: "text", text: "It is nearly ready." }] }; }
      return { usage: {}, stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "bid_check", input: { tender: "kyengera" } }] };
    };
    const r = await t.call("POST", "/api/assistant/chat", { messages: [{ role: "user", content: "How is the Kyengera bid looking?" }] }, boss);
    ai.converse = orig;
    assert.equal(r.status, 200);
    const result = JSON.parse(seen);
    assert.equal(result.checked, true); assert.ok(["ready", "nearly", "not ready"].includes(result.verdict)); assert.ok(Array.isArray(result.other_problems));
    assert.equal(calls.slice(before).some((c) => c.tools.some((x) => x.name === "record_bid_check")), false);     // asking about the check does not run one
  });
});
