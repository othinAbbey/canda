import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import { startTestApp } from "./support/testApp.js";

const reg = (t, email, extra = {}) => t.call("POST", "/api/auth/register", { email, password: "password123", organization_name: `${email} Ltd`, ...extra });
const stub = () => { const sent = []; const server = http.createServer((req, res) => { let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => { sent.push(b); res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ id: "x", SMSMessageData: { Recipients: [{ status: "Success" }] } })); }); }); return { server, sent }; };
const listen = (s) => new Promise((r) => s.server.listen(0, "127.0.0.1", r));

describe("the Buildsuite360 team needs a verified email", () => {
  let t, mail;
  before(async () => {
    mail = stub(); await listen(mail);
    t = await startTestApp({ env: { BUILDSUITE_TEAM_EMAILS: "boss@buildsuite360.test,ghost@buildsuite360.test", RESEND_API_KEY: "k", RESEND_ENDPOINT: `http://127.0.0.1:${mail.server.address().port}/e` } });
  });
  after(async () => { await t.close(); mail.server.close(); });

  it("signing up with a team address gives no team rights until its mailbox is proved", async () => {
    const r = await reg(t, "boss@buildsuite360.test");
    const token = r.body.token;
    let me = (await t.call("GET", "/api/me", null, token)).body;
    assert.equal(me.platform_team, false);
    assert.equal((await t.call("GET", "/api/social/voice", null, token)).status, 403);
    assert.equal(me.permissions.includes("catalog:write"), false);

    const code = (/\b(\d{6})\b/.exec(JSON.parse(mail.sent.at(-1)).text) || [])[1];
    assert.equal((await t.call("POST", "/api/me/email/verify", { code }, token)).status, 200);
    me = (await t.call("GET", "/api/me", null, token)).body;
    assert.equal(me.platform_team, true);
    assert.equal((await t.call("GET", "/api/social/voice", null, token)).status, 200);
  });

  it("a company admin cannot hand out team rights by creating an account with a team address", async () => {
    const boss = (await reg(t, "owner@acme.test")).body.token;
    await t.call("POST", "/api/users", { email: "ghost@buildsuite360.test", password: "password123", role: "viewer" }, boss);
    // ghost@ IS on the team list, but its mailbox was never proved: no team rights
    const ok = await t.call("POST", "/api/auth/login", { email: "ghost@buildsuite360.test", password: "password123" });
    assert.equal((await t.call("GET", "/api/social/voice", null, ok.body.token)).status, 403);
  });
});

describe("limits on codes, sign-ups and passwords", () => {
  let t, sms;
  before(async () => {
    sms = stub(); await listen(sms);
    t = await startTestApp({ env: { AFRICASTALKING_API_KEY: "k", AFRICASTALKING_USERNAME: "u", AFRICASTALKING_ENDPOINT: `http://127.0.0.1:${sms.server.address().port}/m` } });
  });
  after(async () => { await t.close(); sms.server.close(); });

  it("changing the phone number is not a way round the wait between texts", async () => {
    const token = (await reg(t, "a@one.test")).body.token;
    assert.equal((await t.call("POST", "/api/me/phone", { phone: "+256700000010" }, token)).status, 200);
    const again = await t.call("POST", "/api/me/phone", { phone: "+256700000011" }, token);
    assert.equal(again.status, 429);
    assert.equal(sms.sent.length, 1);
  });

  it("one phone number can only be texted three times an hour, however many accounts ask", async () => {
    const before = sms.sent.length;
    const results = [];
    for (let i = 0; i < 5; i++) { const token = (await reg(t, `v${i}@many.test`)).body.token; results.push((await t.call("POST", "/api/me/phone", { phone: "+256700000099" }, token)).status); }
    assert.deepEqual(results, [200, 200, 200, 429, 429]);
    assert.equal(sms.sent.length - before, 3);
  });

  it("very long passwords are refused rather than hashed", async () => {
    const long = "x".repeat(201);
    assert.equal((await t.call("POST", "/api/auth/register", { email: "long@pw.test", password: long, organization_name: "Long Ltd" })).status, 400);
    assert.equal((await t.call("POST", "/api/auth/login", { email: "a@one.test", password: long })).status, 401);
  });

  it("an address can only create so many accounts an hour", async () => {
    const t2 = await startTestApp();
    try {
      const codes = [];
      for (let i = 0; i < 12; i++) codes.push((await reg(t2, `bulk${i}@x.test`)).status);
      assert.deepEqual(codes.slice(0, 10), Array(10).fill(201));
      assert.deepEqual(codes.slice(10), [429, 429]);
    } finally { await t2.close(); }
  });
});

describe("the visitor's address behind a proxy", () => {
  const failLogin = (base, ip) => fetch(`${base}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json", ...(ip ? { "x-forwarded-for": ip } : {}) }, body: JSON.stringify({ email: "no@one.test", password: "wrongpassword" }) }).then((r) => r.status);

  it("trusted proxy: lockouts are per visitor, so one person cannot lock out everyone", async () => {
    const t = await startTestApp({ env: { TRUST_PROXY: "true" } });
    try {
      for (let i = 0; i < 10; i++) assert.equal(await failLogin(t.base, "9.9.9.9"), 401);
      assert.equal(await failLogin(t.base, "9.9.9.9"), 429);          // that visitor is locked out...
      assert.equal(await failLogin(t.base, "8.8.8.8"), 401);          // ...someone else is not
      assert.equal(await failLogin(t.base, "1.1.1.1, 9.9.9.9"), 429); // a forged first entry doesn't help: the proxy's own (last) entry counts
    } finally { await t.close(); }
  });

  it("no proxy: a forged X-Forwarded-For header cannot dodge the lockout", async () => {
    const t = await startTestApp();
    try {
      for (let i = 0; i < 10; i++) assert.equal(await failLogin(t.base, `7.7.7.${i}`), 401);
      assert.equal(await failLogin(t.base, "6.6.6.6"), 429);
    } finally { await t.close(); }
  });
});

describe("marketplace emails cannot be used to spam", () => {
  let t, mail;
  before(async () => {
    mail = stub(); await listen(mail);
    t = await startTestApp({ env: { RESEND_API_KEY: "k", RESEND_ENDPOINT: `http://127.0.0.1:${mail.server.address().port}/e` } });
  });
  after(async () => { await t.close(); mail.server.close(); });

  it("one company's new listings email the others at most five times an hour, and newlines in a title stay out of the subject", async () => {
    const poster = (await reg(t, "poster@spam.test")).body.token;
    const reader = (await reg(t, "reader@other.test", { notify_subcontracts: true })).body.token;
    const code = (/\b(\d{6})\b/.exec(JSON.parse(mail.sent.at(-1)).text) || [])[1];
    await t.call("POST", "/api/me/email/verify", { code }, reader);
    const before = mail.sent.length;
    for (let i = 0; i < 7; i++) await t.call("POST", "/api/market/listings", { kind: "subcontract", title: `Job ${i}\nBcc: evil@x.test`, trade: "Roofing", contact_email: "poster@spam.test" }, poster);
    const sent = mail.sent.slice(before).map((b) => JSON.parse(b)).filter((m) => m.to === "reader@other.test");
    assert.equal(sent.length, 5);
    assert.ok(sent.every((m) => !/[\r\n]/.test(m.subject)));
  });
});
