import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import { accessFor, readAccess } from "../src/domain/docRequest.js";
import { normalise } from "../src/services/aiClient.js";
import { startTestApp } from "./support/testApp.js";

const sink = () => { const sent = []; const server = http.createServer((req, res) => { let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => { sent.push(JSON.parse(b)); res.writeHead(200, { "content-type": "application/json" }); res.end('{"id":"m"}'); }); }); return { server, sent }; };

describe("reading how the bid documents are obtained", () => {
  it("keeps only a real address, an https link and a known way", () => {
    const n = normalise({ requirements: [], document_access: "paid_email", contact_email: "Bids@Entity.go.ug.", documents_url: "javascript:alert(1)" });
    assert.equal(n.document_access, "paid_email"); assert.equal(n.contact_email, "bids@entity.go.ug"); assert.equal(n.documents_url, null);
    assert.equal(normalise({ requirements: [], document_access: "steal" }).document_access, null);
  });
  it("the built-in reader tells free from bought", () => {
    assert.equal(readAccess("Bid documents are free of charge and can be requested from procurement@ppda.go.ug").document_access, "free_email");
    assert.equal(readAccess("Documents on payment of a non-refundable fee of UGX 100,000. Email bids@x.go.ug").document_access, "paid_email");
    assert.equal(readAccess("Download the documents free at https://egpuganda.go.ug/notice/1").document_access, "free_download");
    assert.equal(readAccess("nothing useful here").document_access, null);
  });
});

describe("a notice that only says 'email us for the documents'", () => {
  it("still gives the address and lets the person ask, even from a reading made before this was recorded", async () => {
    const { accessFor } = await import("../src/domain/docRequest.js");
    const old = accessFor({ description: "Bidding documents for large works may be obtained by email request to tenders@works.go.ug" }, {});
    assert.equal(old.access, "email"); assert.equal(old.contact_email, "tenders@works.go.ug"); assert.equal(old.contacts[0].purpose, "unknown");
    assert.equal(accessFor({}, { how_to_obtain: "Send an email to bids@x.go.ug", document_fee: "UGX 200,000" }).access, "paid_email");
    assert.equal(accessFor({}, { document_access: "free_email", contact_email: "a@b.co" }).access, "free_email");
    assert.equal(accessFor({ description: "Supply of laptops" }, {}).access, null);
    assert.equal(normalise({ requirements: [], contact_email: "a@b.co" }).document_access, "email");
  });
});

describe("telling the addresses in a notice apart", () => {
  it("keeps every address with what it is for, and cleans what the AI returns", () => {
    const n = normalise({ requirements: [], contacts: [
      { email: "Bids@Entity.go.ug", purpose: "bid_submission", note: "Bids shall be delivered to" }, { email: "docs@entity.go.ug", purpose: "documents_request" },
      { email: "docs@entity.go.ug", purpose: "other" }, { email: "questions@entity.go.ug", purpose: "banana" }, { email: "not-an-email", purpose: "inquiries" } ] });
    assert.deepEqual(n.contacts.map((c) => [c.email, c.purpose]), [["bids@entity.go.ug", "bid_submission"], ["docs@entity.go.ug", "documents_request"], ["questions@entity.go.ug", "other"]]);
    assert.equal(n.contact_email, "docs@entity.go.ug");
  });
  it("asks the documents address, falls back to the questions address, and never the submission address alone", () => {
    const pick = (contacts) => accessFor({}, { contacts }).contact_email;
    assert.equal(pick([{ email: "sub@x.go.ug", purpose: "bid_submission" }, { email: "docs@x.go.ug", purpose: "documents_request" }, { email: "q@x.go.ug", purpose: "inquiries" }]), "docs@x.go.ug");
    assert.equal(pick([{ email: "sub@x.go.ug", purpose: "bid_submission" }, { email: "q@x.go.ug", purpose: "inquiries" }]), "q@x.go.ug");
    assert.equal(pick([{ email: "sub@x.go.ug", purpose: "bid_submission" }]), null);
    assert.equal(accessFor({}, { contacts: [{ email: "sub@x.go.ug", purpose: "bid_submission" }] }).contacts[0].label, "for submitting the bid");
  });
  it("with no purposes recorded, one address is offered and several are left for the person to choose", () => {
    assert.equal(accessFor({ description: "Contact a@x.go.ug" }, {}).contact_email, "a@x.go.ug");
    assert.equal(accessFor({ description: "Contact a@x.go.ug or b@x.go.ug" }, {}).contact_email, null);
    assert.equal(accessFor({ description: "Contact a@x.go.ug or b@x.go.ug" }, {}).contacts.length, 2);
  });
});

describe("requesting bid documents by email", () => {
  let t, mail, boss, pm, other, tender;
  before(async () => {
    mail = sink(); await new Promise((r) => mail.server.listen(0, "127.0.0.1", r));
    t = await startTestApp({ env: { RESEND_API_KEY: "k", RESEND_ENDPOINT: `http://127.0.0.1:${mail.server.address().port}/e` } });
    boss = await t.account("boss@acme.test"); pm = await t.account("pm@acme.test", "manager", boss); other = await t.account("x@other.test");
    tender = (await t.call("POST", "/api/tenders", { title: "Kyengera Health Centre", buyer: "Wakiso District", deadline: "2027-03-01" }, boss)).body;
    const pmId = (await t.call("GET", "/api/me", null, pm)).body.id;
    await t.call("POST", `/api/tenders/${tender.id}/tasks`, { title: "Get the documents", assignee: pmId }, boss);
    await t.db.query("UPDATE users SET email_verified_at = $1 WHERE email IN ('boss@acme.test', 'pm@acme.test')", [new Date().toISOString()]);
    await t.db.query("UPDATE tenders SET ai_status = 'done', ai_summary = $1 WHERE id = $2", [JSON.stringify({ document_access: "paid_email", contact_email: "bids@wakiso.go.ug", document_fee: "UGX 100,000", deadline: "2027-03-01" }), tender.id]);
  });
  after(async () => { await t.close(); mail.server.close(); });
  const url = (p = "") => `/api/tenders/${tender.id}/doc-request${p}`;

  it("shows what the notice says, and drafts the email without sending it", async () => {
    const s = (await t.call("GET", url(), null, boss)).body;
    assert.equal(s.access, "paid_email"); assert.equal(s.paid, true); assert.equal(s.fee, "UGX 100,000"); assert.equal(s.contact_email, "bids@wakiso.go.ug");
    const before = mail.sent.length;
    const d = (await t.call("POST", url("/draft"), {}, boss)).body;
    assert.equal(d.to, "bids@wakiso.go.ug"); assert.match(d.subject, /Kyengera Health Centre/); assert.match(d.body, /payment details/); assert.deepEqual(d.cc, ["pm@acme.test"]);
    assert.equal(mail.sent.length, before, "a draft sends nothing");
  });

  it("sends from the person's address, copies the team, and refuses outsiders or a made-up copy", async () => {
    const bad = (b) => t.call("POST", url("/send"), { to: "bids@wakiso.go.ug", subject: "Docs", body: "Please send the documents.", ...b }, boss).then((r) => r.status);
    assert.equal(await bad({ to: "not-an-email" }), 400);
    assert.equal(await bad({ cc: ["stranger@elsewhere.com"] }), 400);          // only people in your own company can be copied
    assert.equal(await bad({ body: "x" }), 400);
    assert.equal((await t.call("POST", url("/send"), { to: "bids@wakiso.go.ug", subject: "Docs", body: "Please send the documents." }, other)).status, 404);   // another company's tender
    const r = await t.call("POST", url("/send"), { to: "bids@wakiso.go.ug", subject: "Request\r\nBcc: spy@x.com", body: "Please send the payment details.", cc: ["pm@acme.test"], paid: true }, boss);
    assert.equal(r.status, 200); assert.equal(r.body.request.status, "awaiting_proof");
    const m = mail.sent.at(-1);
    assert.deepEqual(m.to, "bids@wakiso.go.ug"); assert.deepEqual(m.cc, ["pm@acme.test"]); assert.equal(m.reply_to, "boss@acme.test"); assert.doesNotMatch(m.subject, /[\r\n]/);
  });

  it("needs proof of payment before it can be sent on, and attaches it", async () => {
    assert.equal((await t.call("POST", url("/proof/send"), {}, boss)).status, 400);
    assert.equal((await t.call("POST", url("/proof?name=receipt.pdf"), null, boss, Buffer.from("not a pdf"))).status, 400);
    const pdf = Buffer.from("%PDF-1.4 receipt for UGX 100,000");
    assert.equal((await t.call("POST", url("/proof?name=receipt.pdf"), null, boss, pdf)).status, 201);
    assert.equal((await t.call("GET", url(), null, boss)).body.request.status, "proof_ready");
    const done = await t.call("POST", url("/proof/send"), {}, boss);
    assert.equal(done.status, 200); assert.equal(done.body.request.status, "proof_sent");
    const m = mail.sent.at(-1);
    assert.equal(m.attachments[0].filename, "receipt.pdf"); assert.equal(Buffer.from(m.attachments[0].content, "base64").toString(), pdf.toString());
    assert.deepEqual(m.cc, ["pm@acme.test"]);
    assert.equal((await t.call("POST", url("/proof/send"), {}, boss)).status, 409);       // not sent twice by accident
    const back = await t.call("GET", url("/proof"), null, boss); assert.equal(back.status, 200);
  });

  it("keeps colleagues' addresses and payment receipts from people who cannot act on the request", async () => {
    const viewer = await t.account("view@acme.test", "viewer", boss);
    const s = (await t.call("GET", url(), null, viewer)).body;
    assert.equal(s.can_act, false); assert.deepEqual(s.cc_options, []); assert.equal(s.request.to, undefined); assert.equal(s.request.proof, undefined);
    assert.equal((await t.call("GET", url("/proof"), null, viewer)).status, 403);
    assert.equal((await t.call("POST", url("/draft"), {}, viewer)).status, 403);
    assert.equal((await t.call("POST", url("/send"), { to: "bids@wakiso.go.ug", subject: "Docs", body: "Please send the documents." }, viewer)).status, 403);
    assert.equal((await t.call("GET", url("/proof"), null, other)).status, 404);
  });

  it("will not send from an address the person has not confirmed", async () => {
    const fresh = await t.account("new@acme.test", "manager", boss);
    const tn = (await t.call("POST", "/api/tenders", { title: "Another bid" }, fresh)).body;
    const r = await t.call("POST", `/api/tenders/${tn.id}/doc-request/send`, { to: "bids@wakiso.go.ug", subject: "Docs", body: "Please send the documents." }, fresh);
    assert.equal(r.status, 403); assert.match(r.body.error, /confirm your email/);
  });

  it("limits how many emails one tender can send in a day", async () => {
    let last;
    for (let i = 0; i < 6; i++) last = await t.call("POST", url("/send"), { to: "bids@wakiso.go.ug", subject: `Again ${i}`, body: "Please send the documents." }, boss);
    assert.equal(last.status, 429);
  });
});
