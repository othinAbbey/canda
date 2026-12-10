import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { startTestApp } from "./support/testApp.js";
import { cleanAcceptance, needsAcceptance, retentionPolicy } from "../src/domain/legal.js";

const DAY = 86400000;
const OK = { accept_terms: true, confirm_age: true };
const signup = (t, email, extra = {}) => t.call("POST", "/api/auth/register", { email, password: "password123", organization_name: `${email} Ltd`, ...OK, ...extra });

describe("the acceptance rules", () => {
  const legal = { requireAcceptance: true, termsVersion: "v2", privacyVersion: "p2" };
  it("needs both boxes, explicitly", () => {
    assert.throws(() => cleanAcceptance({}), /accept the Terms/);
    assert.throws(() => cleanAcceptance({ accept_terms: "true", confirm_age: true }), /accept the Terms/);        // a string is not a tick
    assert.throws(() => cleanAcceptance({ accept_terms: true }), /18 or older/);
    cleanAcceptance({ accept_terms: true, confirm_age: true });
  });
  it("asks again when a version changes, or the age was never confirmed, and not at all when switched off", () => {
    const ok = { terms_version: "v2", privacy_version: "p2", age_confirmed_at: "2026-01-01" };
    assert.equal(needsAcceptance(ok, legal), false);
    assert.equal(needsAcceptance({ ...ok, terms_version: "v1" }, legal), true);
    assert.equal(needsAcceptance({ ...ok, privacy_version: "p1" }, legal), true);
    assert.equal(needsAcceptance({ ...ok, age_confirmed_at: null }, legal), true);
    assert.equal(needsAcceptance({}, legal), true);
    assert.equal(needsAcceptance({}, { ...legal, requireAcceptance: false }), false);
  });
  it("states how long each kind of data is kept", () => {
    const r = retentionPolicy({ retention: { auditDays: 1095, contactDays: 365 }, legal: { deleteGraceDays: 14 } });
    assert.equal(r.audit_days, 1095); assert.equal(r.deletion_grace_days, 14); assert.equal(r.reminders_days, 180);
  });
});

describe("terms, privacy policy and the 18+ confirmation", () => {
  let t, boss;
  before(async () => { t = await startTestApp({ env: { REQUIRE_TERMS_ACCEPTANCE: "true", LEGAL_NAME: "Acme Software Ltd", LEGAL_EMAIL: "privacy@acme.test" } }); boss = (await signup(t, "boss@acme.test")).body.token; });
  after(() => t.close());

  it("refuses sign-up unless both boxes are ticked, and records what was accepted", async () => {
    assert.equal((await t.call("POST", "/api/auth/register", { email: "a@x.test", password: "password123", organization_name: "A Ltd" })).status, 400);
    assert.equal((await t.call("POST", "/api/auth/register", { email: "a@x.test", password: "password123", organization_name: "A Ltd", accept_terms: true })).status, 400);       // 18+ missing
    assert.equal((await t.call("POST", "/api/auth/register", { email: "a@x.test", password: "password123", organization_name: "A Ltd", confirm_age: true })).status, 400);        // terms missing
    const me = (await t.call("GET", "/api/me", null, boss)).body;
    assert.equal(me.legal.needs_acceptance, false); assert.equal(me.legal.accepted_terms_version, me.legal.current_terms_version);
    const rows = await t.db.query("SELECT kind, version FROM consents WHERE user_id = $1 ORDER BY kind", [me.id]);
    assert.deepEqual(rows.map((r) => r.kind), ["age", "privacy", "terms"]);
    assert.equal(rows.find((r) => r.kind === "terms").version, me.legal.current_terms_version);
  });

  it("shows the plans publicly, with prices and limits only", async () => {
    const r = await t.call("GET", "/api/plans");
    assert.equal(r.status, 200);
    assert.ok(r.body.length >= 1);
    assert.ok(r.body.every((p) => p.name && typeof p.price_monthly === "number" && p.limits && Object.keys(p).sort().join() === "code,currency,limits,name,price_monthly"));   // only what a visitor needs
    assert.ok(r.body.some((p) => p.code === "free"));
  });

  it("is public: who runs the service, the versions, the age limit and how long data is kept", async () => {
    const r = await t.call("GET", "/api/legal");
    assert.equal(r.status, 200);
    assert.equal(r.body.controller.name, "Acme Software Ltd"); assert.equal(r.body.controller.email, "privacy@acme.test"); assert.equal(r.body.controller.country, "Uganda");
    assert.equal(r.body.min_age, 18); assert.ok(r.body.terms_version); assert.equal(r.body.retention.deletion_grace_days, 14);
  });

  it("holds back everything except identity, acceptance, export and deletion until the current terms are accepted", async () => {
    await t.call("POST", "/api/users", { email: "new@acme.test", password: "password123", role: "manager" }, boss);       // an administrator adds someone: they have accepted nothing
    const token = (await t.call("POST", "/api/auth/login", { email: "new@acme.test", password: "password123" })).body.token;
    assert.equal((await t.call("GET", "/api/me", null, token)).body.legal.needs_acceptance, true);
    const blocked = await t.call("GET", "/api/projects", null, token);
    assert.equal(blocked.status, 403); assert.match(blocked.body.error, /accept the updated Terms/);
    assert.equal((await t.call("GET", "/api/me/export", null, token)).status, 200);                                     // their rights are never held back
    assert.equal((await t.call("POST", "/api/me/consent", { accept_terms: true }, token)).status, 400);                  // both boxes
    const ok = await t.call("POST", "/api/me/consent", OK, token);
    assert.equal(ok.status, 200); assert.equal(ok.body.legal.needs_acceptance, false);
    assert.equal((await t.call("GET", "/api/projects", null, token)).status, 200);
  });

  it("asks everyone again when the terms change", async () => {
    await t.db.query("UPDATE users SET terms_version = '2020-01-01' WHERE email = 'boss@acme.test'");                    // as if the current version were newer than theirs
    assert.equal((await t.call("GET", "/api/me", null, boss)).body.legal.needs_acceptance, true);
    assert.equal((await t.call("GET", "/api/projects", null, boss)).status, 403);
    assert.equal((await t.call("POST", "/api/me/consent", OK, boss)).status, 200);
    assert.equal((await t.call("GET", "/api/projects", null, boss)).status, 200);
    const rows = await t.db.query("SELECT COUNT(*) AS n FROM consents WHERE user_id = (SELECT id FROM users WHERE email = 'boss@acme.test') AND kind = 'terms'");
    assert.equal(Number(rows[0].n), 2);                                                                                   // the first acceptance and this one: a history, not an overwrite
  });
});

describe("deleting an account", () => {
  let t, mail, svc;
  const delay = (ms) => new Promise((r) => setTimeout(r, ms));
  before(async () => { t = await startTestApp({ env: { DELETE_GRACE_DAYS: "14" } }); svc = t.app.services.maintenance; });
  after(() => t.close());
  const del = (token, body = { password: "password123", confirm: "DELETE" }) => t.call("POST", "/api/me/delete", body, token);
  const login = (email) => t.call("POST", "/api/auth/login", { email, password: "password123" });
  const rows = (sql, ...p) => t.db.query(sql, p);

  it("needs the password and the word DELETE", async () => {
    const a = await t.account("a@one.test");
    assert.equal((await del(a, { password: "wrongpassword", confirm: "DELETE" })).status, 400);
    assert.equal((await del(a, { password: "password123", confirm: "yes" })).status, 400);
    assert.equal((await t.call("GET", "/api/me", null, a)).status, 200);                                                 // nothing happened
  });

  it("will not leave a company with people and no administrator", async () => {
    const boss = await t.account("boss@two.test");
    await t.account("worker@two.test", "manager", boss);
    const r = await del(boss);
    assert.equal(r.status, 400); assert.match(r.body.error, /only administrator/);
  });

  it("signs the person out everywhere and schedules it; signing in again cancels it", async () => {
    const boss = await t.account("boss@three.test"); const mate = await t.account("mate@three.test", "manager", boss);
    const mateId = (await t.call("GET", "/api/me", null, mate)).body.id;
    await t.call("PATCH", `/api/users/${mateId}`, { role: "admin" }, boss);                                              // now there is another administrator
    const r = await del(boss);
    assert.equal(r.status, 200); assert.equal(r.body.scheduled, true); assert.equal(r.body.whole_company, false); assert.equal(r.body.grace_days, 14);
    assert.equal((await t.call("GET", "/api/me", null, boss)).status, 401);                                              // the old session is dead
    assert.equal((await t.call("GET", "/api/me", null, mate)).status, 200);                                              // the teammate is not affected
    const back = await login("boss@three.test");
    assert.equal(back.status, 200); assert.equal(back.body.deletion_cancelled, true);
    assert.equal((await rows("SELECT deletion_requested_at AS d FROM users WHERE email = 'boss@three.test'"))[0].d, null);
    assert.equal((await del(back.body.token)).status, 200);                                                              // and they can ask again
  });

  it("when the time is up the person goes, their name leaves the audit trail, and what they added stays with the company, unsigned", async () => {
    const boss = await t.account("boss@four.test"); const leaver = await t.account("leaver@four.test", "manager", boss);
    const leaverId = (await t.call("GET", "/api/me", null, leaver)).body.id;
    const project = (await t.call("POST", "/api/projects", { name: "Kyengera Clinic" }, boss)).body.id;
    const log = (await t.call("POST", "/api/logs", { project, work: "Poured the slab", date: "2026-12-01" }, leaver)).body.id;
    await t.db.query("INSERT INTO messages (id, created, name, email, message, organization_id, status) VALUES ('m1', $1, 'Leaver', 'leaver@four.test', 'Hello', (SELECT organization_id FROM users WHERE email = 'boss@four.test'), 'new')", [new Date().toISOString()]);
    assert.equal((await del(leaver)).status, 200);
    const asked = Date.now();
    await svc.tick(asked + 13 * DAY);
    assert.equal((await rows("SELECT id FROM users WHERE id = $1", leaverId)).length, 1);                              // not yet: 13 days is inside the 14
    const out = await svc.tick(asked + 15 * DAY);
    assert.ok(out.deleted.users >= 1);                                                                                  // (an account asked for in an earlier test is due too)
    assert.equal((await rows("SELECT id FROM users WHERE id = $1", leaverId)).length, 0);
    assert.equal((await rows("SELECT id FROM consents WHERE user_id = $1", leaverId)).length, 0);                       // their personal records go with them
    assert.equal((await rows("SELECT id FROM messages WHERE id = 'm1'")).length, 0);                                    // and the messages they sent
    assert.equal((await rows("SELECT COUNT(*) AS n FROM audit WHERE user_email = 'leaver@four.test'"))[0].n, 0);
    assert.ok((await rows("SELECT COUNT(*) AS n FROM audit WHERE user_email = 'deleted user'"))[0].n > 0);             // the trail remains, without the name
    const kept = (await rows("SELECT created_by FROM logs WHERE id = $1", log))[0];
    assert.equal(kept.created_by, null);                                                                                // the company keeps its log, with no author
    assert.equal((await t.call("GET", `/api/projects/${project}`, null, boss)).status, 200);
    assert.equal((await login("leaver@four.test")).status, 401);
  });

  it("the only person in a company takes the whole workspace with them, and only theirs", async () => {
    const solo = await t.account("solo@five.test"), other = await t.account("boss@six.test");
    const sp = (await t.call("POST", "/api/projects", { name: "Solo project" }, solo)).body.id;
    await t.call("POST", "/api/tenders", { title: "Solo tender", status: "interested" }, solo);
    const op = (await t.call("POST", "/api/projects", { name: "Other project" }, other)).body.id;
    const r = await del(solo);
    assert.equal(r.status, 200); assert.equal(r.body.whole_company, true);
    assert.equal((await rows("SELECT deletion_requested_at AS d FROM organizations WHERE id = (SELECT organization_id FROM users WHERE email = 'solo@five.test')"))[0].d !== null, true);
    const out = await svc.tick(Date.now() + 15 * DAY);
    assert.equal(out.deleted.organizations, 1);
    assert.equal((await rows("SELECT id FROM users WHERE email = 'solo@five.test'")).length, 0);
    assert.equal((await rows("SELECT id FROM projects WHERE id = $1", sp)).length, 0);
    assert.equal((await rows("SELECT id FROM tenders WHERE title = 'Solo tender'")).length, 0);
    assert.equal((await t.call("GET", `/api/projects/${op}`, null, other)).status, 200);                                 // another company is untouched
  });

  it("signing in again also saves the company when it was the only person who asked", async () => {
    const solo = await t.account("solo@seven.test");
    await t.call("POST", "/api/projects", { name: "Keep me" }, solo);
    await del(solo);
    const back = await login("solo@seven.test");
    assert.equal(back.body.deletion_cancelled, true);
    assert.equal((await rows("SELECT deletion_requested_at AS d FROM organizations WHERE id = (SELECT organization_id FROM users WHERE email = 'solo@seven.test')"))[0].d, null);
    assert.equal((await svc.tick(Date.now() + 30 * DAY)).deleted.organizations, 0);
  });

  it("downloads everything held about the person, without secrets, and only theirs", async () => {
    const boss = await t.account("boss@eight.test"); const mate = await t.account("mate@eight.test", "manager", boss);
    const project = (await t.call("POST", "/api/projects", { name: "P" }, boss)).body.id;
    await t.call("POST", "/api/logs", { project, work: "My log", date: "2026-12-02" }, mate);
    await t.call("POST", "/api/logs", { project, work: "Someone else's log", date: "2026-12-02" }, boss);
    const r = await t.call("GET", "/api/me/export", null, mate);
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-disposition"), /buildsuite360-my-data\.json/);
    const data = r.body;                                                                                                 // JSON, already read
    assert.equal(data.profile.email, "mate@eight.test");
    assert.equal("password_hash" in data.profile, false); assert.equal("token_version" in data.profile, false);
    assert.deepEqual(data.created_records.logs.map((l) => l.work), ["My log"]);
    assert.ok(data.activity.length > 0); assert.ok(data.company.name);
    assert.equal((await t.call("GET", "/api/me/export", null, mate)).status, 429);                                       // not over and over
  });
});

describe("removing old data", () => {
  let t, svc, orgId, userId;
  const old = (days) => new Date(Date.now() - days * DAY).toISOString();
  const count = async (sql, ...p) => Number((await t.db.query(sql, p))[0].n);
  before(async () => {
    t = await startTestApp({ env: { RETENTION_CONTACT_DAYS: "365", RETENTION_AUDIT_DAYS: "1095" } }); svc = t.app.services.maintenance;
    const token = await t.account("boss@ret.test");
    const me = (await t.call("GET", "/api/me", null, token)).body; orgId = me.organization_id; userId = me.id;
  });
  after(() => t.close());

  it("removes what has been kept long enough, keeps the rest, and runs once a day", async () => {
    const ins = (sql, ...p) => t.db.query(sql, p);
    await ins("DELETE FROM verifications WHERE user_id = $1", userId);                                                    // the sign-up code, so the two below are the only ones
    await ins("INSERT INTO verifications (user_id, kind, target, code_hash, attempts, sent_at, expires) VALUES ($1,'phone','+256700000000','x',0,$2,$3)", userId, old(5), old(4));         // long expired
    await ins("INSERT INTO verifications (user_id, kind, target, code_hash, attempts, sent_at, expires) VALUES ($1,'email','a@b.c','x',0,$2,$3)", userId, old(0), new Date(Date.now() + 600000).toISOString());   // still valid
    for (const [id, days, status] of [["r_old", 200, "sent"], ["r_new", 10, "sent"], ["r_pending", 400, "pending"]]) await ins("INSERT INTO reminders (id, created, organization_id, user_id, title, remind_at, status, source) VALUES ($1,$2,$3,$4,'t',$5,$6,'you')", id, old(days), orgId, userId, old(days), status);
    for (const [id, days, status] of [["a_old", 100, "done"], ["a_new", 5, "done"], ["a_pending", 100, "pending"]]) await ins("INSERT INTO assistant_actions (id, created, organization_id, user_id, tool, input, summary, status) VALUES ($1,$2,$3,$4,'x','{}','s',$5)", id, old(days), orgId, userId, status);
    for (const [id, days] of [["c_old", 400], ["c_new", 30]]) await ins("INSERT INTO messages (id, created, name, email, message, organization_id, status) VALUES ($1,$2,'n','n@x.test','hello',$3,'new')", id, old(days), orgId);
    await ins("INSERT INTO audit (id, at, user_id, user_email, action, entity, summary, organization_id) VALUES ('au_old', $1, NULL, 'x@y.z', 'login', 'users', 's', $2)", old(1200), orgId);

    const out = await svc.tick(Date.now());
    assert.equal(out.retention.verification_codes, 1); assert.equal(out.retention.reminders, 1); assert.equal(out.retention.assistant_actions, 1);
    assert.equal(out.retention.contact_messages, 1); assert.equal(out.retention.audit_entries, 1);
    assert.equal(await count("SELECT COUNT(*) AS n FROM verifications WHERE user_id = $1", userId), 1);                  // the valid code stays
    assert.deepEqual((await t.db.query("SELECT id FROM reminders ORDER BY id")).map((r) => r.id), ["r_new", "r_pending"]);   // a waiting reminder is never purged
    assert.deepEqual((await t.db.query("SELECT id FROM assistant_actions ORDER BY id")).map((r) => r.id), ["a_new", "a_pending"]);
    assert.deepEqual((await t.db.query("SELECT id FROM messages ORDER BY id")).map((r) => r.id), ["c_new"]);
    assert.equal(await count("SELECT COUNT(*) AS n FROM audit WHERE id = 'au_old'"), 0);
    assert.equal((await svc.tick(Date.now())).retention, null);                                                          // already done today
  });
});
