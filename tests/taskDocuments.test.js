import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { startTestApp } from "./support/testApp.js";

describe("documents uploaded for a company task", () => {
  let t, admin, pm, pm2, viewer, rival, ids = {}, task, other;
  const up = (token, id, name, body = "%PDF-1.4 x", q = "") => t.call("POST", `/api/tender_tasks/${id}/documents?name=${encodeURIComponent(name)}${q}`, null, token, Buffer.from(body));

  before(async () => {
    t = await startTestApp({ env: { AI_AUTO_READ: "false" } });
    admin = await t.account("a@x.com");
    const make = async (email, role, boss = admin) => { const tok = await t.account(email, role, boss); ids[email] = (await t.call("GET", "/api/me", null, tok)).body.id; return tok; };
    pm = await make("pm@x.com", "manager"); pm2 = await make("pm2@x.com", "manager"); viewer = await make("v@x.com", "viewer"); rival = await t.account("boss@rival.test");
    const tender = (await t.call("POST", "/api/tenders", { title: "Health Centre", deadline: "2027-03-01" }, admin)).body;
    task = (await t.call("POST", `/api/tenders/${tender.id}/tasks`, { title: "Get the tax clearance", assignee: ids["pm@x.com"] }, admin)).body;
    other = (await t.call("POST", `/api/tenders/${tender.id}/tasks`, { title: "Prepare BoQ", assignee: ids["pm2@x.com"] }, admin)).body;
  });
  after(() => t.close());

  it("the person it is assigned to uploads, and it appears on the task and in Company Documents", async () => {
    const r = await up(pm, task.id, "tcc.pdf", "%PDF-1.4 tax", "&kind=tax_clearance&expires=2027-12-31");
    assert.equal(r.status, 201); assert.equal(r.body.task, task.id); assert.equal(r.body.kind, "tax_clearance");
    const onTask = await t.call("GET", `/api/tender_tasks/${task.id}/documents`, null, pm);
    assert.deepEqual(onTask.body.map((d) => d.name), ["tcc.pdf"]);
    const lib = await t.call("GET", "/api/company-documents", null, admin);
    const d = lib.body.documents.find((x) => x.name === "tcc.pdf");
    assert.ok(d); assert.equal(d.task_title, "Get the tax clearance");
    assert.equal((await t.call("GET", `/api/tender_tasks/${task.id}/documents/${r.body.id}/download`, null, pm)).status, 200);
    // the readiness check sees it too: it is an ordinary library document
    assert.equal((await t.call("GET", `/api/company-documents/${r.body.id}/download`, null, admin)).status, 200);
  });

  it("people who assign tasks can upload too; others cannot, and cannot see a task that is not theirs", async () => {
    assert.equal((await up(admin, task.id, "extra.pdf")).status, 201);
    assert.equal((await up(pm2, task.id, "no.pdf")).status, 404);                          // not their task: they cannot even see it
    assert.equal((await up(viewer, task.id, "no.pdf")).status, 404);
    assert.equal((await t.call("GET", `/api/tender_tasks/${task.id}/documents`, null, pm2)).status, 404);
    assert.equal((await up(rival, task.id, "no.pdf")).status, 404);
    assert.equal((await up(pm, task.id, "run.exe", "MZ")).status, 400);
    assert.equal((await up(pm, task.id, "x.pdf", "a", "&kind=nonsense")).status, 400);
  });

  it("a document belongs to its own task only", async () => {
    const mine = (await t.call("GET", `/api/tender_tasks/${task.id}/documents`, null, pm)).body[0];
    assert.equal((await t.call("GET", `/api/tender_tasks/${other.id}/documents/${mine.id}/download`, null, pm2)).status, 404);
    assert.deepEqual((await t.call("GET", `/api/tender_tasks/${other.id}/documents`, null, pm2)).body, []);
  });

  it("the document stays in the library if the task is removed", async () => {
    await t.db.query("DELETE FROM tender_tasks WHERE id = $1", [task.id]);
    const lib = (await t.call("GET", "/api/company-documents", null, admin)).body.documents;
    assert.ok(lib.some((d) => d.name === "tcc.pdf"));
  });
});
