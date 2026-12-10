import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { startTestApp } from "./support/testApp.js";
import { assess, cleanMatches, cleanProfile, isSpecific, kindOfRequirement, libraryPrint, ruleMatch, validity } from "../src/domain/readiness.js";

const DAY = 86400000, ymd = (ms) => new Date(ms).toISOString().slice(0, 10), ahead = (d) => ymd(Date.now() + d * DAY);
const req = (id, text, mandatory = false, status = "pending") => ({ id, text, mandatory, status });
const doc = (id, kind, expires = null, extra = {}) => ({ id, kind, expires, name: `${kind}.pdf`, sha256: id, ...extra });

describe("company readiness rules", () => {
  it("tells what a requirement asks for, and what is made for one tender only", () => {
    assert.equal(kindOfRequirement("Valid tax clearance certificate from URA"), "tax_clearance");
    assert.equal(kindOfRequirement("Certified copy of certificate of incorporation"), "incorporation");
    assert.equal(kindOfRequirement("Audited accounts for the last three years"), "audited_accounts");
    assert.equal(kindOfRequirement("Bidders must be nice"), null);
    assert.ok(isSpecific("Bid security of UGX 5,000,000"));
    assert.ok(isSpecific("Power of attorney authorising the signatory"));
    assert.ok(!isSpecific("Valid trading licence"));
  });
  it("matches on the kind of document without any AI", () => {
    const m = ruleMatch([req("a", "Trading licence"), req("b", "Bid security 2%"), req("c", "Something odd here")], [doc("d1", "trading_licence")]);
    assert.deepEqual(m.a.docs, ["d1"]); assert.equal(m.b.kind, "specific"); assert.equal(m.c.kind, "unknown");
  });
  it("does not count a document that has expired, or will have by the deadline", () => {
    const ctx = { today: "2026-12-10", deadline: "2027-01-31" };
    assert.equal(validity(doc("x", "vat", null), ctx), "ok");
    assert.equal(validity(doc("x", "vat", "2026-12-01"), ctx), "expired");
    assert.equal(validity(doc("x", "vat", "2027-01-15"), ctx), "expires_before");
    assert.equal(validity(doc("x", "vat", "2027-06-01"), ctx), "ok");
  });
  it("works out the score and verdict itself: specific items are left out, a mandatory gap fails it", () => {
    const requirements = [req("a", "Tax clearance", true), req("b", "Trading licence", true), req("c", "CVs of key staff"), req("d", "Bid security"), req("e", "Insurance", false, "na")];
    const docs = [doc("t", "tax_clearance", "2027-12-31"), doc("l", "trading_licence", "2026-11-01")];
    const r = assess({ requirements, docs, matches: ruleMatch(requirements, docs), today: "2026-12-10", deadline: "2027-02-01" });
    const by = Object.fromEntries(r.items.map((i) => [i.id, i.status]));
    assert.deepEqual(by, { a: "ready", b: "expired", c: "missing", d: "specific", e: "na" });
    assert.equal(r.score, 33);                                // 1 of the 3 things the library could answer
    assert.equal(r.verdict, "not_ready");                     // a mandatory one is expired
    const ok = assess({ requirements: [req("a", "Tax clearance", true)], docs: [doc("t", "tax_clearance")], matches: ruleMatch([req("a", "Tax clearance")], [doc("t", "tax_clearance")]), today: "2026-12-10", deadline: null });
    assert.equal(ok.verdict, "ready"); assert.equal(ok.score, 100);
    const optional = assess({ requirements: [req("c", "CVs of key staff")], docs: [], matches: ruleMatch([req("c", "CVs of key staff")], []), today: "2026-12-10" });
    assert.equal(optional.verdict, "nearly");                 // only an optional one is missing
  });
  it("ignores what the AI invents: unknown references, made-up documents, bad types", () => {
    const refs = { R1: req("a", "Tax clearance"), R2: req("b", "Licence") }, docRefs = { D1: doc("d1", "tax_clearance") };
    const m = cleanMatches({ requirements: [{ ref: "r1", type: "company", documents: ["D1", "D9", "d1"] }, { ref: "R7", type: "company", documents: ["D1"] }, { ref: "R2", type: "weird", documents: ["D1"] }, { ref: "R1", type: "specific" }] }, refs, docRefs);
    assert.deepEqual(m.a.docs, ["d1"]);                       // duplicate and invented references dropped; second answer for R1 ignored
    assert.equal(m.b.kind, "unknown"); assert.deepEqual(m.b.docs, []);
    assert.equal(Object.keys(m).length, 2);
  });
  it("cleans what the AI says about a document: only known kinds, real dates", () => {
    assert.deepEqual(cleanProfile({ kind: "made_up", expires: "next year", title: "  Tax  ", summary: "x" }), { kind: "other", title: "Tax", issuer: null, expires: null, summary: "x" });
    assert.equal(cleanProfile({ kind: "vat", expires: "2027-06-30" }).expires, "2027-06-30");
    assert.equal(cleanProfile({ kind: "vat", expires: "2027-13-45" }).expires, null);
    assert.notEqual(libraryPrint([doc("a", "vat")]), libraryPrint([doc("a", "vat", "2027-01-01")]));
  });
});

describe("company documents and readiness over HTTP", () => {
  let t, ai, boss, pm, viewer, rival, tender, answer, calls;
  const upload = (token, name, body, q = "", bytes = Buffer.from(body)) => t.call("POST", `/api/company-documents?name=${encodeURIComponent(name)}${q}`, null, token, bytes);
  const check = (token, id = tender) => t.call("POST", `/api/tenders/${id}/readiness`, null, token);

  before(async () => {
    calls = [];
    ai = { configured: true, model: "test", converse: async (r) => {
      calls.push(r);
      const name = r.tools[0].name;
      return { stop_reason: "tool_use", content: [{ type: "tool_use", id: "c", name, input: typeof answer[name] === "function" ? answer[name](r) : answer[name] }] };
    } };
    t = await startTestApp({ ai, env: { AI_AUTO_READ: "false" } });
    boss = await t.account("boss@acme.test"); pm = await t.account("pm@acme.test", "manager", boss); viewer = await t.account("v@acme.test", "viewer", boss); rival = await t.account("boss@rival.test");
    tender = (await t.call("POST", "/api/tenders", { title: "Kyengera Health Centre", deadline: ahead(40), status: "interested" }, boss)).body.id;
    for (const text of ["Valid tax clearance certificate", "Certificate of incorporation", "Bid security of UGX 5,000,000", "Audited accounts for 3 years"]) await t.call("POST", `/api/tenders/${tender}/requirements`, { text }, boss);
    await t.db.query("UPDATE tender_requirements SET mandatory = $1 WHERE text = $2", [true, "Valid tax clearance certificate"]);
  });
  after(() => t.close());

  it("lets the team keep documents, the AI labels them, and the person's own choices win", async () => {
    answer = { record_document_profile: { kind: "tax_clearance", title: "Tax clearance 2026", issuer: "URA", expires: ahead(200), summary: "Tax clearance certificate valid for one year." } };
    const a = await upload(boss, "tcc.pdf", "%PDF-1.4 tax");
    assert.equal(a.status, 201);
    assert.equal(a.body.kind, "tax_clearance"); assert.equal(a.body.classified_by, "ai"); assert.equal(a.body.issuer, "URA"); assert.equal(a.body.expires, ahead(200));
    const b = await upload(boss, "reg.pdf", "%PDF-1.4 reg", "&kind=incorporation&expires=" + ahead(900));
    assert.equal(b.body.kind, "incorporation"); assert.equal(b.body.classified_by, "person"); assert.equal(b.body.expires, ahead(900));
    const list = await t.call("GET", "/api/company-documents", null, pm);
    assert.equal(list.body.documents.length, 2); assert.ok(list.body.kinds.length > 5);
    assert.equal((await t.call("GET", `/api/company-documents/${a.body.id}/download`, null, pm)).status, 200);
  });

  it("refuses bad files and details, and keeps each company's library private", async () => {
    assert.equal((await upload(boss, "run.exe", "MZ")).status, 400);
    assert.equal((await upload(boss, "x.pdf", "")).status, 400);
    assert.equal((await upload(boss, "x.pdf", "a", "&kind=nonsense")).status, 400);
    assert.equal((await upload(boss, "x.pdf", "a", "&kind=vat&expires=soon")).status, 400);
    assert.equal((await upload(viewer, "x.pdf", "a")).status, 403);                          // a viewer may look, not add
    const id = (await t.call("GET", "/api/company-documents", null, boss)).body.documents[0].id;
    assert.equal((await t.call("GET", "/api/company-documents", null, rival)).body.documents.length, 0);
    assert.equal((await t.call("GET", `/api/company-documents/${id}/download`, null, rival)).status, 404);
    assert.equal((await t.call("PATCH", `/api/company-documents/${id}`, { kind: "vat" }, rival)).status, 404);
    assert.equal((await t.call("DELETE", `/api/company-documents/${id}`, null, rival)).status, 404);
    assert.equal((await t.call("PATCH", `/api/company-documents/${id}`, { expires: "tomorrow" }, boss)).status, 400);
  });

  it("states how ready the company is, using the library", async () => {
    answer = { record_readiness: (r) => ({ requirements: [
      { ref: "R1", type: "company", documents: ["D1", "D2", "D3"].filter(() => true) },
      { ref: "R2", type: "company", documents: [] },
      { ref: "R3", type: "specific", reason: "Arranged with a bank for this tender" },
      { ref: "R4", type: "company", documents: [], reason: "No accounts in the library" }] }) };
    const r = await check(pm);
    assert.equal(r.status, 201); assert.equal(r.body.ai_used, true);
    const by = Object.fromEntries(r.body.items.map((i) => [i.text.slice(0, 8), i]));
    assert.equal(by["Valid ta"].status, "ready");               // tax clearance in the library, valid past the deadline
    assert.equal(by["Certific"].status, "ready");               // AI named none, but a document of that type exists: the type is trusted
    assert.equal(by["Bid secu"].status, "specific");
    assert.equal(by["Audited "].status, "missing");
    assert.equal(r.body.score, 67); assert.equal(r.body.verdict, "nearly");                 // the missing one is not mandatory
    assert.equal(r.body.stale, false);
    assert.equal((await t.call("GET", `/api/tenders/${tender}/readiness`, null, viewer)).body.score, 67);
  });

  it("goes stale when the library changes, and counts an expiring document as a gap", async () => {
    const id = (await t.call("GET", "/api/company-documents", null, boss)).body.documents.find((d) => d.kind === "tax_clearance").id;
    assert.equal((await t.call("PATCH", `/api/company-documents/${id}`, { expires: ahead(10) }, boss)).status, 200);      // ends before the tender closes
    assert.equal((await t.call("GET", `/api/tenders/${tender}/readiness`, null, boss)).body.stale, true);
    const r = await check(boss);
    const tax = r.body.items.find((i) => /tax/i.test(i.text));
    assert.equal(tax.status, "expired"); assert.match(tax.reason, /before this tender closes/);
    assert.equal(r.body.verdict, "not_ready");                                              // tax clearance is mandatory
  });

  it("falls back to matching by type when the AI fails, and works with the AI off", async () => {
    const was = ai.converse; ai.converse = async () => { throw new Error("down"); };
    const r = await check(boss); ai.converse = was;
    assert.equal(r.status, 201); assert.equal(r.body.ai_used, false); assert.match(r.body.note, /matched .* by their wording/);
    assert.ok(r.body.items.some((i) => i.status === "ready"));
  });

  it("is private to the tender's company and to people who can edit it", async () => {
    assert.equal((await check(viewer)).status, 403);
    assert.equal((await check(rival)).status, 404);
    assert.equal((await t.call("GET", `/api/tenders/${tender}/readiness`, null, rival)).status, 404);
  });

  it("removes a document", async () => {
    const id = (await t.call("GET", "/api/company-documents", null, boss)).body.documents[0].id;
    assert.equal((await t.call("DELETE", `/api/company-documents/${id}`, null, pm)).status, 200);
    assert.equal((await t.call("GET", "/api/company-documents", null, boss)).body.documents.length, 1);
  });
});
