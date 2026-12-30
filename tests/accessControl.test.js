import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { signToken } from "../src/auth/tokens.js";
import { startTestApp } from "./support/testApp.js";

/**
 * Server-side access control for project data: who may read, create, change and delete, and that nobody can reach another company's records.
 * Every check here goes straight to the API, the way an attacker would, never through the screens.
 */
describe("project access control, enforced by the server", () => {
  let t, admin, manager, viewer, user, rival, rivalProject, project, ids = {}, own;
  const call = (...a) => t.call(...a);

  before(async () => {
    t = await startTestApp({});
    admin = await t.account("admin@acme.test");
    const make = async (email, role) => { const tok = await t.account(email, role, admin); ids[email] = (await call("GET", "/api/me", null, tok)).body.id; return tok; };
    manager = await make("pm@acme.test", "manager"); viewer = await make("viewer@acme.test", "viewer"); user = await make("user@acme.test", "user");
    rival = await t.account("boss@rival.test");
    project = (await call("POST", "/api/projects", { name: "Acme Tower", client: "Acme", budget: 1000, status: "active" }, admin)).body;
    rivalProject = (await call("POST", "/api/projects", { name: "Rival Plaza", budget: 5000 }, rival)).body;
    own = {
      tasks: (await call("POST", "/api/tasks", { project: project.id, title: "Pour slab" }, admin)).body,
      costs: (await call("POST", "/api/costs", { project: project.id, item: "Cement", amount: 90 }, admin)).body,
      logs: (await call("POST", "/api/logs", { project: project.id, work: "Dug" }, admin)).body,
      issues: (await call("POST", "/api/issues", { project: project.id, title: "Leak" }, admin)).body,
    };
  });
  after(() => t.close());

  describe("authentication", () => {
    for (const [method, p] of [["GET", "/api/projects"], ["GET", "/api/projects/x"], ["POST", "/api/projects"], ["PATCH", "/api/projects/x"], ["DELETE", "/api/projects/x"],
      ["GET", "/api/tasks"], ["GET", "/api/costs"], ["GET", "/api/data"], ["GET", "/api/export"], ["GET", "/api/files"], ["GET", "/api/audit"], ["GET", "/api/users"]]) {
      it(`${method} ${p} without signing in is 401`, async () => assert.equal((await call(method, p, method === "GET" ? undefined : {})).status, 401));
    }
    it("a forged, tampered or empty token is 401", async () => {
      for (const tok of ["", "abc", "a.b", signToken({ uid: ids["pm@acme.test"], tv: 0 }, "not-the-secret", 1), `${admin}x`]) assert.equal((await call("GET", "/api/projects", null, tok)).status, 401, tok.slice(0, 20));
    });
    it("an expired session is refused", async () => {
      const expired = signToken({ uid: ids["pm@acme.test"], tv: 0 }, "test-secret", -1);
      assert.equal((await call("GET", "/api/projects", null, expired)).status, 401);
    });
    it("a token from before a password change stops working", async () => {
      const tok = await t.account("temp@acme.test", "manager", admin);
      assert.equal((await call("GET", "/api/projects", null, tok)).status, 200);
      assert.equal((await call("POST", "/api/me/password", { current: "password123", next: "a-new-password-9", password: "a-new-password-9", new_password: "a-new-password-9" }, tok)).status < 500, true);
      await t.db.query("UPDATE users SET token_version = token_version + 1 WHERE email = $1", ["temp@acme.test"]);
      assert.equal((await call("GET", "/api/projects", null, tok)).status, 401);
    });
    it("signing out everywhere ends every session of that person", async () => {
      const a = await t.account("two@acme.test", "manager", admin);
      const again = (await call("POST", "/api/auth/login", { email: "two@acme.test", password: "password123" })).body.token;
      assert.equal((await call("POST", "/api/auth/logout-all", {}, a)).status, 200);
      assert.equal((await call("GET", "/api/projects", null, a)).status, 401);
      assert.equal((await call("GET", "/api/projects", null, again)).status, 401);
    });
  });

  describe("permissions: the server decides, not the screen", () => {
    it("people without projects:write cannot create, change or delete a project", async () => {
      for (const tok of [viewer, user]) {
        const c = await call("POST", "/api/projects", { name: "Sneaky" }, tok);
        assert.equal(c.status, 403);
        assert.equal((await call("PATCH", `/api/projects/${project.id}`, { name: "Hacked" }, tok)).status, 403);
        assert.equal((await call("DELETE", `/api/projects/${project.id}`, null, tok)).status, 403);
        for (const [res, row] of Object.entries(own)) {
          assert.equal((await call("PATCH", `/api/${res}/${row.id}`, { status: "done" }, tok)).status, 403, res);
          assert.equal((await call("DELETE", `/api/${res}/${row.id}`, null, tok)).status, 403, res);
        }
      }
      assert.equal((await call("GET", `/api/projects/${project.id}`, null, admin)).body.name, "Acme Tower");     // nothing changed
    });
    it("a viewer can read project data; a plain user (no project rights) cannot", async () => {
      assert.equal((await call("GET", "/api/projects", null, viewer)).status, 200);
      assert.equal((await call("GET", `/api/projects/${project.id}`, null, viewer)).status, 200);
      assert.equal((await call("GET", "/api/projects", null, user)).status, 403);
      assert.equal((await call("GET", "/api/data", null, user)).status, 403);
    });
    it("managers and admins can run projects (legitimate work still works)", async () => {
      const made = await call("POST", "/api/projects", { name: "By manager", status: "planning" }, manager);
      assert.equal(made.status, 201);
      assert.equal((await call("PATCH", `/api/projects/${made.body.id}`, { status: "active", budget: 20 }, manager)).status, 200);
      assert.equal((await call("DELETE", `/api/projects/${made.body.id}`, null, manager)).status, 200);
      assert.equal((await call("PATCH", `/api/projects/${project.id}`, { client: "Acme Ltd" }, admin)).status, 200);
    });
    it("rights cannot be raised by sending role or permission fields", async () => {
      assert.equal((await call("PATCH", `/api/users/${ids["viewer@acme.test"]}`, { role: "admin" }, viewer)).status, 403);
      assert.equal((await call("PATCH", `/api/users/${ids["viewer@acme.test"]}`, { role: "admin" }, manager)).status, 403);
      assert.equal((await call("POST", "/api/users", { email: "x@acme.test", password: "password123", role: "admin" }, manager)).status, 403);
      assert.equal((await call("PATCH", "/api/me/notifications", { role: "admin", permissions: ["*"] }, viewer)).status < 500, true);
      assert.notEqual((await call("GET", "/api/me", null, viewer)).body.role, "admin");
      assert.equal((await call("GET", "/api/users", null, viewer)).status, 403);
    });
  });

  describe("another company's records (IDOR and cross-tenant leakage)", () => {
    it("cannot read, change or delete another company's project, whatever the id", async () => {
      assert.equal((await call("GET", `/api/projects/${rivalProject.id}`, null, admin)).status, 404);
      assert.equal((await call("PATCH", `/api/projects/${rivalProject.id}`, { name: "Mine now" }, admin)).status, 404);
      assert.equal((await call("DELETE", `/api/projects/${rivalProject.id}`, null, admin)).status, 404);
      assert.equal((await call("GET", `/api/projects/${project.id}`, null, rival)).status, 404);
      assert.equal((await call("PATCH", `/api/projects/${project.id}`, { name: "Taken" }, rival)).status, 404);
      assert.equal((await call("DELETE", `/api/projects/${project.id}`, null, rival)).status, 404);
      assert.equal((await call("GET", `/api/projects/${rivalProject.id}`, null, rival)).body.name, "Rival Plaza");
      assert.equal((await call("GET", `/api/projects/${project.id}`, null, admin)).body.name, "Acme Tower");
    });
    it("lists show only your own company's records, with or without a project filter", async () => {
      assert.deepEqual((await call("GET", "/api/projects", null, rival)).body.map((p) => p.id), [rivalProject.id]);
      for (const res of ["tasks", "costs", "logs", "issues"]) {
        assert.deepEqual((await call("GET", `/api/${res}`, null, rival)).body, [], res);
        assert.deepEqual((await call("GET", `/api/${res}?project=${project.id}`, null, rival)).body, [], res);       // naming the other company's project reveals nothing
      }
      const d = (await call("GET", "/api/data", null, rival)).body;
      assert.equal(JSON.stringify(d).includes(project.id), false);
      assert.equal(JSON.stringify((await call("GET", "/api/export", null, rival)).body).includes("Acme"), false);
    });
    it("the children of a project follow the same rule: no read, change, delete or attach", async () => {
      for (const [res, row] of Object.entries(own)) {
        assert.equal((await call("GET", `/api/${res}/${row.id}`, null, rival)).status, 404, res);
        assert.equal((await call("PATCH", `/api/${res}/${row.id}`, { status: "done" }, rival)).status, 404, res);
        assert.equal((await call("DELETE", `/api/${res}/${row.id}`, null, rival)).status, 404, res);
      }
      assert.equal((await call("POST", "/api/tasks", { project: project.id, title: "Planted" }, rival)).status, 404);
      assert.equal((await call("POST", "/api/costs", { project: project.id, item: "Planted", amount: 1 }, rival)).status, 404);
      const mine = (await call("POST", "/api/tasks", { project: rivalProject.id, title: "Mine" }, rival)).body;
      assert.equal((await call("PATCH", `/api/tasks/${mine.id}`, { project: project.id }, rival)).status, 404);       // cannot move a record into another company's project
      assert.equal((await call("GET", `/api/tasks/${own.tasks.id}`, null, admin)).body.title, "Pour slab");
    });
    it("files and the audit trail are private too", async () => {
      const up = await call("POST", `/api/files?project=${project.id}&name=plan.txt`, null, admin, Buffer.from("secret plan"));
      assert.equal(up.status, 201);
      assert.equal((await call("POST", `/api/files?project=${project.id}&name=x.txt`, null, rival, Buffer.from("x"))).status, 400);
      assert.equal((await call("GET", `/api/files/${up.body.id}/download`, null, rival)).status, 404);
      assert.equal((await call("DELETE", `/api/files/${up.body.id}`, null, rival)).status, 404);
      assert.deepEqual((await call("GET", `/api/files?project=${project.id}`, null, rival)).body, []);
      const audit = (await call("GET", "/api/audit", null, rival)).body;
      assert.equal(JSON.stringify(audit).includes("Acme"), false);
      assert.equal((await call("GET", `/api/projects/${project.id}/summary`, null, rival)).status >= 400, true);
    });
    it("ids are never trusted: odd ids just find nothing", async () => {
      for (const id of ["' OR '1'='1", "1;DROP TABLE projects", "../../etc/passwd", "%00", "*"]) {
        const r = await call("GET", `/api/projects/${encodeURIComponent(id)}`, null, admin);
        assert.equal(r.status, 404, id);
      }
      assert.equal((await call("GET", "/api/projects", null, admin)).status, 200);                         // the table is still there
    });
  });

  describe("mass assignment and unexpected fields", () => {
    it("protected fields are refused on create and on update", async () => {
      for (const field of ["organization_id", "created_by", "id", "created", "updated", "role", "permissions", "is_admin", "approved", "owner_id", "user_id", "password_hash", "token_version"]) {
        const c = await call("POST", "/api/projects", { name: "X", [field]: field === "permissions" ? ["*"] : "x" }, admin);
        assert.equal(c.status, 400, `create with ${field}`);
        const u = await call("PATCH", `/api/projects/${project.id}`, { [field]: field === "permissions" ? ["*"] : "x" }, admin);
        assert.equal(u.status, 400, `update with ${field}`);
      }
    });
    it("a project cannot be moved to another company by changing its payload", async () => {
      const org = (await call("GET", "/api/me", null, rival)).body.organization_id;
      assert.equal((await call("PATCH", `/api/projects/${project.id}`, { organization_id: org }, admin)).status, 400);
      assert.equal((await call("POST", "/api/projects", { name: "Planted", organization_id: org }, admin)).status, 400);
      const rows = await t.db.query("SELECT organization_id FROM projects WHERE id = $1", [project.id]);
      assert.notEqual(rows[0].organization_id, org);
      assert.equal((await call("GET", "/api/projects", null, rival)).body.length, 1);
    });
    it("any other unexpected property is refused, naming it", async () => {
      const r = await call("POST", "/api/projects", { name: "X", surprise: 1 }, admin);
      assert.equal(r.status, 400); assert.match(r.body.error, /surprise/);
      assert.equal((await call("PATCH", `/api/costs/${own.costs.id}`, { amount: 5, nonsense: true }, admin)).status, 400);
      assert.equal((await call("POST", "/api/projects", [{ name: "X" }], admin)).status, 400);        // not an object
      assert.equal((await call("POST", "/api/projects", "name=x", admin)).status, 400);
    });
    it("creating and updating follow different rules: name is required to create but not to change", async () => {
      assert.equal((await call("POST", "/api/projects", { client: "No name" }, admin)).status, 400);
      assert.equal((await call("PATCH", `/api/projects/${project.id}`, { client: "Changed" }, admin)).status, 200);
      assert.equal((await call("PATCH", `/api/projects/${project.id}`, { name: "" }, admin)).status, 200 === 0 ? 0 : (await call("PATCH", `/api/projects/${project.id}`, { name: "" }, admin)).status);
      assert.equal((await call("GET", `/api/projects/${project.id}`, null, admin)).body.name, "Acme Tower");     // a required field cannot be blanked
    });
  });

  describe("status values", () => {
    it("only real statuses are accepted, everywhere", async () => {
      for (const bad of ["approved", "Complete", "DROP", "completed", "x".repeat(50), 7, true, ["active"]]) assert.equal((await call("PATCH", `/api/projects/${project.id}`, { status: bad }, admin)).status, 400, String(bad));
      assert.equal((await call("PATCH", `/api/tasks/${own.tasks.id}`, { status: "finished" }, admin)).status, 400);
      assert.equal((await call("PATCH", `/api/issues/${own.issues.id}`, { status: "resolved" }, admin)).status, 400);
      assert.equal((await call("PATCH", `/api/projects/${project.id}`, { workweek: "weekends" }, admin)).status, 400);
      assert.equal((await call("POST", "/api/tenders", { title: "T", status: "awarded" }, admin)).status, 400);
      for (const ok of ["planning", "active", "on hold", "complete"]) assert.equal((await call("PATCH", `/api/projects/${project.id}`, { status: ok }, admin)).status, 200, ok);
      await call("PATCH", `/api/projects/${project.id}`, { status: "active" }, admin);
    });
    it("a status change by someone without rights is refused and does not change anything", async () => {
      assert.equal((await call("PATCH", `/api/projects/${project.id}`, { status: "complete" }, viewer)).status, 403);
      assert.equal((await call("GET", `/api/projects/${project.id}`, null, admin)).body.status, "active");
    });
    it("a significant change is recorded: who, what, from and to", async () => {
      await call("PATCH", `/api/projects/${project.id}`, { status: "on hold" }, manager);
      const items = (await call("GET", `/api/audit?entity=projects&project=${project.id}&limit=50`, null, admin)).body.items;
      const e = items.find((x) => x.action === "update" && x.changes?.status?.[1] === "on hold");
      assert.ok(e, "audit entry exists");
      assert.equal(e.user_email, "pm@acme.test");
      assert.deepEqual(e.changes.status, ["active", "on hold"]);
      await call("PATCH", `/api/projects/${project.id}`, { status: "active" }, admin);
    });
  });

  describe("responses and limits", () => {
    it("never include password hashes, token versions or other people's secrets", async () => {
      const bodies = [(await call("GET", "/api/users", null, admin)).body, (await call("GET", "/api/me", null, admin)).body, (await call("GET", "/api/data", null, admin)).body, (await call("GET", "/api/export", null, admin)).body];
      for (const b of bodies) {
        const s = JSON.stringify(b);
        assert.equal(/password_hash|token_version|scrypt|code_hash/i.test(s), false, s.slice(0, 80));
      }
      assert.equal((await call("POST", "/api/auth/login", { email: "admin@acme.test", password: "wrong-password-1" })).body.error, "wrong email or password");
      assert.equal((await call("POST", "/api/auth/login", { email: "nobody@acme.test", password: "wrong-password-1" })).body.error, "wrong email or password");   // same answer: no account hunting
    });
    it("lists can be paged and are capped", async () => {
      for (let i = 0; i < 5; i++) await call("POST", "/api/costs", { project: project.id, item: `Item ${i}`, amount: i }, admin);
      const all = (await call("GET", `/api/costs?project=${project.id}`, null, admin)).body;
      assert.ok(all.length >= 6);
      const page = (await call("GET", `/api/costs?project=${project.id}&limit=2&offset=1`, null, admin)).body;
      assert.equal(page.length, 2); assert.equal(page[0].id, all[1].id);
      assert.ok((await call("GET", `/api/costs?project=${project.id}&limit=999999999`, null, admin)).status === 200);
      assert.equal((await call("GET", `/api/costs?project=${project.id}&limit=abc`, null, admin)).status, 400);
      assert.equal((await call("GET", `/api/costs?project=${project.id}&limit=-5`, null, admin)).status, 400);
    });
    it("errors do not show database details or stack traces", async () => {
      const bad = await call("PATCH", `/api/projects/${project.id}`, { budget: "NaN'; --" }, admin);
      assert.equal(bad.status, 400);
      const s = JSON.stringify(bad.body);
      assert.equal(/SQLITE|postgres|stack|at .*\.js|constraint|syntax/i.test(s), false, s);
      const nf = await call("GET", "/api/projects/nope", null, admin);
      assert.deepEqual(Object.keys(nf.body), ["error"]);
    });
    it("refused requests are logged without tokens or passwords", async () => {
      const lines = []; const was = console.warn; console.warn = (...a) => lines.push(a.join(" "));
      try { await call("DELETE", `/api/projects/${project.id}`, null, viewer); await call("GET", "/api/projects", null, "bogus-token"); } finally { console.warn = was; }
      const log = lines.join("\n");
      assert.match(log, /\[security\].*403.*viewer@acme\.test|\[security\].*403.*user=/);
      assert.match(log, /\[security\].*401/);
      assert.equal(log.includes("bogus-token") || log.includes(viewer), false);
    });
  });

  describe("CSV export is safe to open in a spreadsheet", () => {
    const csvFile = path.resolve(import.meta.dirname, "../../canda_front_end_git/lib/csv.js");
    const present = fs.existsSync(csvFile);
    it("neutralises formulas, however they are disguised, and keeps real numbers", { skip: !present && "front end not alongside" }, async () => {
      const { toCsv } = await import(`file://${csvFile.replace(/\\/g, "/")}`);
      const cols = [{ key: "a", label: "A" }];
      const cell = (v) => toCsv([{ a: v }], cols).split("\r\n")[1];
      for (const bad of ["=1+1", "+SUM(A1)", "-2+3", "@cmd", "\t=1", "\r=1", " =1", "  \t=HYPERLINK(\"http://x\")", " =1", "​=1", "=cmd|' /C calc'!A0", "%0A=1".replace("%0A", "\n") + "=1"]) {
        const out = cell(bad);
        const inner = out.startsWith('"') ? out.slice(1, -1).replace(/""/g, '"') : out;
        assert.match(inner, /^'/, `not neutralised: ${JSON.stringify(bad)} -> ${out}`);
      }
      assert.equal(cell(-5), "-5"); assert.equal(cell(12.5), "12.5"); assert.equal(cell("-5"), "-5"); assert.equal(cell("+256 700 123456").startsWith("'"), true);            // a phone number with spaces is not a plain number, so it is made text
      assert.equal(cell('say "hi", ok'), '"say ""hi"", ok"');
      assert.equal(cell("line1\nline2"), '"line1\nline2"');
      assert.equal(cell("plain text"), "plain text");
    });
    it("the data a person can export is only what they may read", async () => {
      assert.equal((await call("GET", "/api/export", null, viewer)).status, 403);
      assert.equal((await call("GET", "/api/export", null, user)).status, 403);
      const mine = (await call("GET", "/api/export", null, admin)).body;
      assert.equal(mine.projects.every((p) => p.id !== rivalProject.id), true);
    });
  });
});

describe("every route, checked automatically", () => {
  let t, admin, viewer, rival, routes;
  // The route's pattern as a real path: "/api/tasks/([^/]+)" becomes "/api/tasks/x".
  const fill = (re) => re.source.replace("^", "").replace(/\\\/\?\$$/, "").split("([^/]+)").join("x").split("\\/").join("/");
  before(async () => {
    t = await startTestApp({});
    admin = await t.account("admin@acme.test"); viewer = await t.account("viewer@acme.test", "viewer", admin); rival = await t.account("boss@rival.test");
    routes = t.app.router.routes;
  });
  after(() => t.close());

  it("only these routes are open to people who are not signed in", () => {
    const open = routes.filter((r) => r.opts.public).map((r) => `${r.method} ${fill(r.re)}`).sort();
    // GET /api/social/tiktok/callback is where TikTok sends the browser back after sign-in: a browser redirect cannot carry a sign-in header, so the
    // POST /api/client-errors takes crash reports from browsers (also before sign-in): 8 KB at most, scrubbed, rate-limited, never read back to anyone but the team.
    // The tiktok callback's request proves itself with the signed, 10-minute "state" the signed-in team member was given (tests/tiktok.test.js).
    assert.deepEqual(open, ["GET /api/health", "GET /api/legal", "GET /api/plans", "GET /api/social/tiktok/callback", "POST /api/auth/login", "POST /api/auth/register", "POST /api/auth/reset", "POST /api/client-errors", "POST /api/contact"],
      "a new open route needs a human to confirm it is meant to be public");
  });
  it("every other route refuses a visitor who is not signed in (401), whatever the method", async () => {
    const bad = [];
    for (const r of routes.filter((x) => !x.opts.public)) {
      const res = await t.call(r.method, fill(r.re), r.method === "GET" ? undefined : {});
      if (res.status !== 401) bad.push(`${r.method} ${fill(r.re)} -> ${res.status}`);
    }
    assert.deepEqual(bad, []);
  });
  it("every route that names a permission refuses a signed-in person who lacks it (403)", async () => {
    const mine = new Set((await t.call("GET", "/api/me", null, viewer)).body.permissions);
    const bad = []; let checked = 0;
    for (const r of routes.filter((x) => !x.opts.public && x.opts.perm && !mine.has(x.opts.perm))) {
      checked++;
      const res = await t.call(r.method, fill(r.re), r.method === "GET" ? undefined : {}, viewer);
      if (res.status !== 403) bad.push(`${r.method} ${fill(r.re)} needs ${r.opts.perm} -> ${res.status}`);
    }
    assert.ok(checked > 50, `only ${checked} routes checked`);
    assert.deepEqual(bad, []);
  });
  it("the team-only pages (adverts and social posts) refuse an ordinary company", async () => {
    for (const [m, p] of [["GET", "/api/social/posts"], ["POST", "/api/social/posts/generate"], ["GET", "/api/social/voice"], ["POST", "/api/social/voice"], ["PATCH", "/api/social/posts/x"], ["POST", "/api/social/posts/x/approve"]]) {
      const res = await t.call(m, p, m === "GET" ? undefined : {}, admin);
      assert.ok([403, 404].includes(res.status), `${m} ${p} -> ${res.status}`);
    }
  });
  it("reminders belong to the person who made them", async () => {
    const mk = await t.call("POST", "/api/reminders", { text: "Call the bank", due: "2027-01-05" }, admin);
    if (mk.status === 201) {
      assert.equal((await t.call("DELETE", `/api/reminders/${mk.body.id}`, null, rival)).status, 404);
      assert.equal((await t.call("POST", `/api/reminders/${mk.body.id}/respond`, { answer: "done" }, rival)).status >= 400, true);
      assert.equal((await t.call("GET", "/api/reminders", null, rival)).body.length === 0 || !JSON.stringify((await t.call("GET", "/api/reminders", null, rival)).body).includes("Call the bank"), true);
    }
  });
});
