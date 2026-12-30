import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { startTestApp } from "./support/testApp.js";
import { EVENTS, fingerprint, safePath, scrub } from "../src/domain/analytics.js";

describe("our own analytics: feature-use counts and crash reports", () => {
  let t, team, viewer, other;
  const project = (token, name = "Gulu clinic") => t.call("POST", "/api/projects", { name, client: "Gulu DLG", budget: 1000000, location: "Gulu", status: "active", start: "2026-10-01", end: "2027-03-01" }, token);
  const report = async (token = team, q = "") => (await t.call("GET", `/api/analytics/usage${q}`, null, token));
  const crash = (body, raw) => t.call("POST", "/api/client-errors", null, undefined, raw ?? JSON.stringify(body));

  before(async () => {
    t = await startTestApp({ env: { BUILDSUITE_TEAM_EMAILS: "team@buildsuite.test" } });
    team = await t.account("team@buildsuite.test");
    viewer = await t.account("viewer@buildsuite.test", "viewer", team);
    other = await t.account("boss@acme.test");
  });
  after(() => t.close());

  it("every counted feature is a real route", () => {
    const real = new Set(t.app.router.routes.map((r) => `${r.method} ${r.pattern}`));
    for (const key of Object.keys(EVENTS)) assert.ok(real.has(key), `${key} is not a route`);
  });

  it("counts a successful use, per company, and nothing else", async () => {
    assert.equal((await project(team)).status, 201);
    assert.equal((await project(team, "Mbale school")).status, 201);
    assert.equal((await project(other, "Acme warehouse")).status, 201);
    await new Promise((r) => setTimeout(r, 100));                                   // counting is not waited for
    const r = (await report()).body, e = r.events.find((x) => x.event === "project_created");
    assert.equal(e.total, 3); assert.equal(e.companies, 2); assert.equal(e.label, "Projects created");
    assert.equal(r.daily[0].actions, 3); assert.equal(r.daily[0].companies, 2);
  });

  it("does not count a failed request, a visitor, or a refused one", async () => {
    const before = (await report()).body.events.find((x) => x.event === "project_created").total;
    assert.equal((await t.call("POST", "/api/projects", {}, team)).status, 400);
    assert.equal((await t.call("POST", "/api/projects", { name: "x" })).status, 401);
    assert.equal((await t.call("POST", "/api/projects", { name: "Nope" }, viewer)).status, 403);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal((await report()).body.events.find((x) => x.event === "project_created").total, before);
  });

  it("keeps only counts: no names, addresses or contents anywhere in what is stored or shown", async () => {
    const rows = await t.db.query("SELECT * FROM feature_use_counts");
    assert.deepEqual(Object.keys(rows[0]).sort(), ["day", "event", "n", "organization_id"]);
    const text = JSON.stringify((await report()).body);
    for (const secret of ["Gulu", "Mbale", "Acme", "team@buildsuite.test", "boss@acme.test", "1000000"]) assert.ok(!text.includes(secret), `report shows ${secret}`);
  });

  it("the report and the crash list are for the team only", async () => {
    for (const [m, p] of [["GET", "/api/analytics/usage"], ["GET", "/api/analytics/errors"], ["DELETE", "/api/analytics/errors/x"]]) {
      assert.equal((await t.call(m, p, null, viewer)).status, 403, p);
      assert.equal((await t.call(m, p, null, other)).status, 403, p);
      assert.equal((await t.call(m, p)).status, 401, p);
    }
    assert.equal((await report(team, "?days=9999")).body.days, 90);                // the period is limited
    assert.equal((await report(team, "?days=abc")).body.days, 30);
  });

  it("the report includes growth from the data we already hold", async () => {
    const g = (await report()).body.growth;
    assert.ok(g.companies_total >= 2 && g.users_total >= 3);
    assert.ok(g.new_companies.length >= 1 && /^\d{4}-\d\d-\d\d$/.test(g.new_companies[0].day));
  });

  it("takes a crash report from a browser with no sign-in, and groups repeats", async () => {
    const body = { kind: "error", message: "TypeError: Cannot read properties of undefined (reading 'replace')", stack: "at fit (app.js:1:27190)\nat drawFrame (app.js:1:34778)", path: "/pm/social" };
    assert.equal((await crash(body)).status, 200);
    assert.equal((await crash({ ...body, message: body.message })).status, 200);
    const list = (await t.call("GET", "/api/analytics/errors", null, team)).body;
    assert.equal(list.length, 1); assert.equal(list[0].n, 2); assert.equal(list[0].source, "browser"); assert.equal(list[0].path, "/pm/social");
  });

  it("scrubs emails, tokens, numbers and query strings before saving, and strips ids from the page", async () => {
    await crash({ kind: "promise", message: "Failed for abby@tuningforks.co on https://buildsuite360.org/pm/tenders?code=SECRET123&next=/x at +256 700 123456 id 4839201", stack: "token eyJhbGciOi.eyJzdWIiOjE.abcDEF123 and Bearer abc.def.ghi", path: "https://buildsuite360.org/pm/projects/0my9pct3j0009d54d4f3075890?token=zzz#frag" });
    const row = (await t.call("GET", "/api/analytics/errors", null, team)).body.find((e) => /Failed for/.test(e.message));
    const all = JSON.stringify(row);
    for (const secret of ["abby@", "tuningforks", "SECRET123", "700 123456", "4839201", "eyJhbGci", "abc.def.ghi", "0my9pct3j", "zzz", "frag", "buildsuite360.org"]) assert.ok(!all.includes(secret), `kept ${secret}`);
    assert.equal(row.path, "/pm/projects/:id");
  });

  it("ignores noise and bad reports, and limits size and rate", async () => {
    const n = (await t.call("GET", "/api/analytics/errors", null, team)).body.length;
    for (const message of ["ResizeObserver loop limit exceeded", "Script error.", "Failed to fetch", "chrome-extension://abc/x.js broke"]) assert.equal((await crash({ message })).status, 200);
    assert.equal((await t.call("GET", "/api/analytics/errors", null, team)).body.length, n, "noise is not stored");
    assert.equal((await crash({ nope: 1 })).status, 400);
    assert.equal((await crash({ message: "x", kind: "weird" })).status, 400);
    assert.equal((await crash(null, "not json")).status, 400);
    assert.equal((await crash({ message: "y".repeat(9000) })).status, 413);
    let limited = 0; for (let i = 0; i < 40; i++) if ((await crash({ message: `distinct failure number ${i} xx${"abcdefghij"[i % 10]}` })).status === 429) limited++;
    assert.ok(limited > 0, "a flood from one address is stopped");
  });

  it("records an unexpected server failure by route pattern, never the real address", async () => {
    t.app.services.analytics.serverError(new Error("boom for 123456 at /api/tenders/abcdefghijklmnopqrstuvwx?x=1"), "/api/tenders/:id");
    await new Promise((r) => setTimeout(r, 150));
    const row = (await t.call("GET", "/api/analytics/errors", null, team)).body.find((e) => e.source === "server");
    assert.equal(row.path, "/api/tenders/:id"); assert.ok(!/123456|abcdefghijklmnop|x=1/.test(row.message));
  });

  it("a team member can clear a crash from the list", async () => {
    const id = (await t.call("GET", "/api/analytics/errors", null, team)).body[0].id;
    assert.equal((await t.call("DELETE", `/api/analytics/errors/${id}`, null, team)).status, 200);
    assert.equal((await t.call("DELETE", `/api/analytics/errors/${id}`, null, team)).status, 404);
  });

  it("old counts and crashes are removed by the daily clean-up", async () => {
    const orgs = await t.db.query("SELECT id FROM organizations LIMIT 1");
    await t.db.query("INSERT INTO feature_use_counts (day, event, organization_id, n) VALUES ('2020-01-01', 'old', $1, 5)", [orgs[0].id]);
    await t.db.query("INSERT INTO client_errors (id, fingerprint, source, message, first_seen, last_seen, n) VALUES ('old1', 'fpold', 'browser', 'old', '2020-01-01T00:00:00Z', '2020-01-01T00:00:00Z', 1)");
    const r = await t.app.services.maintenance.tick(Date.now() + 2 * 86400_000);
    assert.ok(r.retention.usage_counts >= 1 && r.retention.crash_reports >= 1);
    assert.equal((await t.db.query("SELECT * FROM feature_use_counts WHERE event = 'old'")).length, 0);
  });

  it("the helpers", () => {
    assert.equal(scrub("a@b.co"), "[email]");
    assert.equal(safePath("https://x.org/pm/tasks/12345?a=1"), "/pm/tasks/:id");
    assert.equal(safePath("/pm/tenders"), "/pm/tenders");
    assert.equal(fingerprint("browser", "Error 1", "/a"), fingerprint("browser", "Error 2", "/a"));    // numbers do not make a new group
    assert.notEqual(fingerprint("browser", "Error", "/a"), fingerprint("server", "Error", "/a"));
  });
});
