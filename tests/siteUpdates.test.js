import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { startTestApp } from "./support/testApp.js";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

describe("updates sent from the offline site app", () => {
  let t, boss, rival, viewer, project;
  before(async () => {
    t = await startTestApp();
    boss = await t.account("boss@site.test"); rival = await t.account("boss@rival.test");
    viewer = await t.account("viewer@site.test", "viewer", boss);
    project = (await t.call("POST", "/api/projects", { name: "Kyengera Clinic" }, boss)).body.id;
  });
  after(() => t.close());

  it("saves a daily log once, however many times the phone sends it", async () => {
    const body = { client_id: "log-0001-aaaa", kind: "log", data: { project, date: "2026-12-02", weather: "Sunny", workers: 14, work: "Poured the first floor slab", delays: "Cement arrived late" } };
    const first = await t.call("POST", "/api/site/updates", body, boss);
    assert.equal(first.status, 201); assert.equal(first.body.duplicate, false);
    const again = await t.call("POST", "/api/site/updates", body, boss);        // the reply was lost, so the phone sends it again
    assert.equal(again.status, 200); assert.equal(again.body.duplicate, true); assert.equal(again.body.id, first.body.id);
    const logs = (await t.call("GET", `/api/logs?project=${project}`, null, boss)).body;
    assert.equal(logs.length, 1);
    assert.equal(logs[0].work, "Poured the first floor slab"); assert.equal(logs[0].workers, 14);
  });

  it("saves an issue, marked as a site report and open", async () => {
    const r = await t.call("POST", "/api/site/updates", { client_id: "issue-0001-aa", kind: "issue", data: { project, title: "Crack in the east wall", severity: "high", detail: "About 2 m long" } }, boss);
    assert.equal(r.status, 201);
    const issue = (await t.call("GET", `/api/issues/${r.body.id}`, null, boss)).body;
    assert.equal(issue.title, "Crack in the east wall"); assert.equal(issue.type, "Site report"); assert.equal(issue.status, "open"); assert.equal(issue.severity, "high");
  });

  it("a refused update can be corrected and sent again with the same id", async () => {
    const bad = await t.call("POST", "/api/site/updates", { client_id: "log-0002-bbbb", kind: "log", data: { project, date: "2026-12-02" } }, boss);   // no work done
    assert.equal(bad.status, 400);
    const ok = await t.call("POST", "/api/site/updates", { client_id: "log-0002-bbbb", kind: "log", data: { project, date: "2026-12-02", work: "Cleared the site" } }, boss);
    assert.equal(ok.status, 201);
  });

  it("saves a photo with the project's documents, once, with its caption", async () => {
    const q = `client_id=photo-0001-aa&project=${project}&name=${encodeURIComponent("slab.png")}&note=${encodeURIComponent("First floor slab")}`;
    const first = await t.call("POST", `/api/site/photos?${q}`, null, boss, PNG);
    assert.equal(first.status, 201);
    const again = await t.call("POST", `/api/site/photos?${q}`, null, boss, PNG);
    assert.equal(again.body.duplicate, true);
    const files = (await t.call("GET", `/api/files?project=${project}`, null, boss)).body;
    assert.equal(files.length, 1);
    assert.equal(files[0].category, "Photos"); assert.equal(files[0].note, "First floor slab"); assert.equal(files[0].name, "slab.png");
  });

  it("ids belong to one company; another company cannot use your project or see your updates", async () => {
    const r = await t.call("POST", "/api/site/updates", { client_id: "log-0001-aaaa", kind: "log", data: { project, work: "Not mine" } }, rival);
    assert.equal(r.status, 404);                                                 // your project does not exist for them, even with a familiar id
    assert.equal((await t.call("GET", `/api/logs?project=${project}`, null, rival)).body.length, 0);
  });

  it("needs the right to change projects (and files, for photos), and a valid id", async () => {
    assert.equal((await t.call("POST", "/api/site/updates", { client_id: "log-0003-cccc", kind: "log", data: { project, work: "x" } }, viewer)).status, 403);
    assert.equal((await t.call("POST", `/api/site/photos?client_id=photo-0002-bb&project=${project}&name=a.png`, null, viewer, PNG)).status, 403);
    assert.equal((await t.call("POST", "/api/site/updates", { client_id: "short", kind: "log", data: { project, work: "x" } }, boss)).status, 400);
    assert.equal((await t.call("POST", "/api/site/updates", { client_id: "log-0004-dddd", kind: "other", data: {} }, boss)).status, 400);
    assert.equal((await t.call("POST", "/api/site/updates", { client_id: "log-0004-dddd", kind: "log", data: { project, work: "x" } })).status, 401);
  });

  it("records an expense once, with its category, supplier and date, and refuses a zero or negative amount", async () => {
    const body = { client_id: "cost-0001-aaa", kind: "cost", data: { project, item: "Cement 50 bags", amount: 1750000, category: "Materials", supplier: "Hima Cement", date: "2026-12-02" } };
    const first = await t.call("POST", "/api/site/updates", body, boss);
    assert.equal(first.status, 201);
    assert.equal((await t.call("POST", "/api/site/updates", body, boss)).body.duplicate, true);
    const costs = (await t.call("GET", `/api/costs?project=${project}`, null, boss)).body;
    assert.equal(costs.length, 1);
    assert.equal(costs[0].item, "Cement 50 bags"); assert.equal(Number(costs[0].amount), 1750000); assert.equal(costs[0].category, "Materials"); assert.equal(costs[0].supplier, "Hima Cement");
    for (const amount of [0, -5, "abc", ""]) assert.equal((await t.call("POST", "/api/site/updates", { client_id: `cost-bad-${String(amount).length}x${typeof amount}`, kind: "cost", data: { project, item: "x", amount } }, boss)).status, 400);
    assert.equal((await t.call("POST", "/api/site/updates", { client_id: "cost-0002-bbb", kind: "cost", data: { project, amount: 100 } }, boss)).status, 400);   // no description
  });

  it("files a receipt photo under Invoices, not with the progress photos; any other category falls back to Photos", async () => {
    const q = (id, extra) => `client_id=${id}&project=${project}&name=receipt.png&note=${encodeURIComponent("Receipt: Cement 50 bags")}${extra}`;
    assert.equal((await t.call("POST", `/api/site/photos?${q("receipt-001-aa", "&category=Invoices")}`, null, boss, PNG)).status, 201);
    assert.equal((await t.call("POST", `/api/site/photos?${q("receipt-002-bb", "&category=Contracts")}`, null, boss, PNG)).status, 201);
    const cats = (await t.call("GET", `/api/files?project=${project}`, null, boss)).body.map((f) => f.category).sort();
    assert.deepEqual(cats, ["Invoices", "Photos", "Photos"]);                         // the earlier progress photo, the receipt, and the one that fell back
  });
});
