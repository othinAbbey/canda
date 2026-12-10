import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import { startTestApp } from "./support/testApp.js";

/** A stand-in for Resend: captures every email sent and answers 200 like the real API. */
function startMailStub() {
  const sent = [];
  const server = http.createServer((req, res) => {
    let body = ""; req.on("data", (d) => (body += d)); req.on("end", () => {
      sent.push(JSON.parse(body));
      res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ id: "m_" + sent.length }));
    });
  });
  return { server, sent };
}
/** A stand-in for Africa's Talking: captures every text sent and answers 200 like the real API. */
function startSmsStub() {
  const sent = [];
  const server = http.createServer((req, res) => {
    let body = ""; req.on("data", (d) => (body += d)); req.on("end", () => {
      sent.push(Object.fromEntries(new URLSearchParams(body)));
      res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ SMSMessageData: { Recipients: [{ status: "Success" }] } }));
    });
  });
  return { server, sent };
}
const codeIn = (text) => (/\b(\d{6})\b/.exec(text) || [])[1];

describe("signing up: email and phone verification, and marketplace notification choices", () => {
  let t, mail, sms;
  before(async () => {
    mail = startMailStub(); sms = startSmsStub();
    await new Promise((r) => mail.server.listen(0, "127.0.0.1", r));
    await new Promise((r) => sms.server.listen(0, "127.0.0.1", r));
    t = await startTestApp({ env: {
      RESEND_API_KEY: "k_resend", RESEND_ENDPOINT: `http://127.0.0.1:${mail.server.address().port}/emails`,
      AFRICASTALKING_API_KEY: "k_at", AFRICASTALKING_USERNAME: "buildsuite360", AFRICASTALKING_ENDPOINT: `http://127.0.0.1:${sms.server.address().port}/messaging`,
    } });
  });
  after(async () => { await t.close(); await new Promise((r) => mail.server.close(r)); await new Promise((r) => sms.server.close(r)); });

  it("sends a code by email on sign-up; the new account starts unverified and NOT opted in to marketplace emails (nothing is pre-ticked)", async () => {
    const before = mail.sent.length;
    const r = await t.call("POST", "/api/auth/register", { email: "new@alpha.test", password: "password123", name: "New", organization_name: "Alpha Ltd" });
    assert.equal(r.status, 201);
    const me = (await t.call("GET", "/api/me", null, r.body.token)).body;
    assert.equal(me.email_verified, false);
    assert.equal(me.phone, null); assert.equal(me.phone_verified, false);
    assert.equal(me.notify_subcontracts, false); assert.equal(me.notify_subcontractors, false);
    assert.equal(mail.sent.length, before + 1);
    assert.equal(mail.sent[before].to, "new@alpha.test");
    assert.match(mail.sent[before].subject, /verify your email/i);
    assert.match(mail.sent[before].text, /\b\d{6}\b/);
  });

  it("a sign-up can opt in to either marketplace email, and only what was ticked is on", async () => {
    const r = await t.call("POST", "/api/auth/register", { email: "quiet@beta.test", password: "password123", name: "Quiet", organization_name: "Beta Ltd", notify_subcontracts: true });
    const me = (await t.call("GET", "/api/me", null, r.body.token)).body;
    assert.equal(me.notify_subcontracts, true); assert.equal(me.notify_subcontractors, false);
  });

  it("verifying: too soon is refused, a wrong code is refused (and counted), the right code verifies, and it cannot be replayed", async () => {
    const r = await t.call("POST", "/api/auth/register", { email: "v@gamma.test", password: "password123", organization_name: "Gamma Ltd" });
    const token = r.body.token;
    const code = codeIn(mail.sent.at(-1).text);

    assert.equal((await t.call("POST", "/api/me/email/resend", null, token)).status, 429);     // the sign-up email was just sent

    const wrong = code === "000000" ? "111111" : "000000";
    const bad = await t.call("POST", "/api/me/email/verify", { code: wrong }, token);
    assert.equal(bad.status, 400); assert.match(bad.body.error, /wrong/i);
    assert.equal((await t.call("GET", "/api/me", null, token)).body.email_verified, false);

    const ok = await t.call("POST", "/api/me/email/verify", { code }, token);
    assert.equal(ok.status, 200); assert.equal(ok.body.email_verified, true);
    assert.equal((await t.call("GET", "/api/me", null, token)).body.email_verified, true);

    // already verified: resending and re-verifying no longer make sense
    assert.equal((await t.call("POST", "/api/me/email/resend", null, token)).status, 400);
    assert.equal((await t.call("POST", "/api/me/email/verify", { code: wrong }, token)).status, 200);   // short-circuits: nothing left to check
  });

  it("six wrong tries locks a code; a fresh one is needed even if it was right all along", async () => {
    const r = await t.call("POST", "/api/auth/register", { email: "lock@delta.test", password: "password123", organization_name: "Delta Ltd" });
    const token = r.body.token, code = codeIn(mail.sent.at(-1).text), wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 6; i++) assert.equal((await t.call("POST", "/api/me/email/verify", { code: wrong }, token)).status, 400);
    const locked = await t.call("POST", "/api/me/email/verify", { code }, token);
    assert.equal(locked.status, 429); assert.match(locked.body.error, /too many/i);
  });

  it("adding a phone number texts a code; a badly formatted number is refused up front", async () => {
    const r = await t.call("POST", "/api/auth/register", { email: "p@epsilon.test", password: "password123", organization_name: "Epsilon Ltd" });
    const token = r.body.token;

    assert.equal((await t.call("POST", "/api/me/phone", { phone: "0700000000" }, token)).status, 400);    // no country code

    const before = sms.sent.length;
    assert.equal((await t.call("POST", "/api/me/phone", { phone: "+256700000001" }, token)).status, 200);
    let me = (await t.call("GET", "/api/me", null, token)).body;
    assert.equal(me.phone, "+256700000001"); assert.equal(me.phone_verified, false);
    assert.equal(sms.sent.length, before + 1);
    assert.equal(sms.sent[before].to, "+256700000001");
    const code = codeIn(sms.sent[before].message);

    assert.equal((await t.call("POST", "/api/me/phone/resend", null, token)).status, 429);                // one was just sent
    assert.equal((await t.call("POST", "/api/me/phone/verify", { code: "000001" === code ? "000002" : "000001" }, token)).status, 400);
    assert.equal((await t.call("POST", "/api/me/phone/verify", { code }, token)).status, 200);
    me = (await t.call("GET", "/api/me", null, token)).body;
    assert.equal(me.phone_verified, true);
  });

  it("notification choices can be changed any time, independently", async () => {
    const r = await t.call("POST", "/api/auth/register", { email: "n@zeta.test", password: "password123", organization_name: "Zeta Ltd" });
    const token = r.body.token;
    const out = await t.call("PATCH", "/api/me/notifications", { notify_subcontracts: false, notify_subcontractors: true }, token);
    assert.equal(out.status, 200); assert.equal(out.body.notify_subcontracts, false); assert.equal(out.body.notify_subcontractors, true);
    const me = (await t.call("GET", "/api/me", null, token)).body;
    assert.equal(me.notify_subcontracts, false); assert.equal(me.notify_subcontractors, true);
  });
});

describe("the subcontracts marketplace emails opted-in, verified people at OTHER companies", () => {
  let t, mail, sms;
  let a, b, c, dToken;      // a: posts listings (Alpha); b, c: teammates at Beta; d: unverified owner at a third company

  async function verifyEmail(token) {
    const code = codeIn(mail.sent.at(-1).text);
    assert.equal((await t.call("POST", "/api/me/email/verify", { code }, token)).status, 200);
  }

  before(async () => {
    mail = startMailStub(); sms = startSmsStub();
    await new Promise((r) => mail.server.listen(0, "127.0.0.1", r));
    await new Promise((r) => sms.server.listen(0, "127.0.0.1", r));
    t = await startTestApp({ env: {
      RESEND_API_KEY: "k_resend", RESEND_ENDPOINT: `http://127.0.0.1:${mail.server.address().port}/emails`,
      AFRICASTALKING_API_KEY: "k_at", AFRICASTALKING_USERNAME: "buildsuite360", AFRICASTALKING_ENDPOINT: `http://127.0.0.1:${sms.server.address().port}/messaging`,
    } });

    const aReg = await t.call("POST", "/api/auth/register", { email: "owner@alpha.test", password: "password123", organization_name: "Alpha Ltd" });
    a = aReg.body.token; await verifyEmail(a);

    const bReg = await t.call("POST", "/api/auth/register", { email: "owner@beta.test", password: "password123", organization_name: "Beta Ltd", notify_subcontracts: true, notify_subcontractors: true });
    b = bReg.body.token; await verifyEmail(b);

    await t.call("POST", "/api/users", { email: "teammate@beta.test", password: "password123", role: "viewer" }, b);
    const cLogin = await t.call("POST", "/api/auth/login", { email: "teammate@beta.test", password: "password123" });
    c = cLogin.body.token; await verifyEmail(c);
    await t.call("PATCH", "/api/me/notifications", { notify_subcontracts: false, notify_subcontractors: true }, c);   // opts out of subcontracts only

    const dReg = await t.call("POST", "/api/auth/register", { email: "owner@gamma.test", password: "password123", organization_name: "Gamma Ltd" });
    dToken = dReg.body.token;        // left unverified on purpose
  });
  after(async () => { await t.close(); await new Promise((r) => mail.server.close(r)); await new Promise((r) => sms.server.close(r)); });

  it("a new SUBCONTRACT notifies the opted-in, verified owner at Beta, but not the opted-out teammate, an unverified owner, or Alpha's own people", async () => {
    const before = mail.sent.length;
    const r = await t.call("POST", "/api/market/listings", { kind: "subcontract", title: "Steel fixing: Mbarara block", trade: "Steel fixing", contact_email: "owner@alpha.test" }, a);
    assert.equal(r.status, 201);
    const recipients = mail.sent.slice(before).map((m) => m.to);
    assert.deepEqual(recipients, ["owner@beta.test"]);
  });

  it("a new SUBCONTRACTOR (availability) notifies everyone opted in to that, including the teammate who opted out of subcontracts only", async () => {
    const before = mail.sent.length;
    const r = await t.call("POST", "/api/market/listings", { kind: "availability", title: "Masonry crew free from January", trade: "Masonry and blockwork", contact_email: "owner@alpha.test" }, a);
    assert.equal(r.status, 201);
    const recipients = mail.sent.slice(before).map((m) => m.to).sort();
    assert.deepEqual(recipients, ["owner@beta.test", "teammate@beta.test"]);
  });

  it("an unverified person can still use the marketplace normally (verification only gates being emailed)", async () => {
    const r = await t.call("GET", "/api/market/listings", null, dToken);
    assert.equal(r.status, 200);
  });
});
