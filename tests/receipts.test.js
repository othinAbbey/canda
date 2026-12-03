import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { startTestApp } from "./support/testApp.js";
import { cleanReceipt, findDuplicate } from "../src/domain/receipts.js";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const DAY = 86400000, ymd = (ms) => new Date(ms).toISOString().slice(0, 10);

describe("reading a receipt into a draft cost: the rules", () => {
  const today = "2026-12-04";
  it("keeps what is sane, flags what is not, and never trusts the AI's types", () => {
    const ok = cleanReceipt({ total: "1750000", date: "2026-12-03", currency: "ugx", supplier: "  Hima   Cement ", description: "50 bags of cement", category: "Materials", confidence: "high", items: [{ name: "Cement", quantity: "50", amount: 1750000 }] }, today);
    assert.deepEqual(ok.receipt, { supplier: "Hima Cement", date: "2026-12-03", amount: 1750000, currency: "UGX", item: "50 bags of cement", category: "Materials", items: [{ name: "Cement", quantity: "50", amount: 1750000 }], confidence: "high", notes: null });
    assert.deepEqual(ok.warnings, []);
    const bad = cleanReceipt({ total: -5, date: "2031-01-01", category: "Snacks", confidence: "sure", description: "x", currency: "BTC" }, today);
    assert.equal(bad.receipt.amount, null); assert.equal(bad.receipt.date, today); assert.equal(bad.receipt.category, "Other"); assert.equal(bad.receipt.confidence, "low"); assert.equal(bad.receipt.currency, null);
    assert.ok(bad.warnings.some((w) => /total could not be read/.test(w))); assert.ok(bad.warnings.some((w) => /looks wrong/.test(w)));
    assert.equal(cleanReceipt({ total: 1e15, description: "x" }, today).receipt.amount, null);
  });
  it("warns about foreign currency, a missing date and a hard-to-read receipt", () => {
    const r = cleanReceipt({ total: 120, currency: "USD", description: "Tools", category: "Equipment", confidence: "medium" }, today);
    assert.ok(r.warnings.some((w) => /in USD/.test(w))); assert.ok(r.warnings.some((w) => /No date/.test(w))); assert.ok(r.warnings.some((w) => /hard to read/.test(w)));
  });
  it("spots a cost that is probably already recorded", () => {
    const costs = [{ id: "c1", item: "Cement", amount: 1750000, date: "2026-12-03", supplier: "Hima Cement Ltd" }, { id: "c2", item: "Sand", amount: 1750000, date: "2026-10-01", supplier: "Hima Cement" }];
    assert.equal(findDuplicate({ amount: 1750000, date: "2026-12-03", supplier: "Hima Cement" }, costs).id, "c1");
    assert.equal(findDuplicate({ amount: 1750000, date: "2026-12-04", supplier: null }, costs).id, "c1");           // a day out, supplier unknown
    assert.equal(findDuplicate({ amount: 1750000, date: "2026-12-03", supplier: "Roofings Ltd" }, costs), null);    // a different supplier
    assert.equal(findDuplicate({ amount: 1750001, date: "2026-12-03", supplier: "Hima Cement" }, costs), null);
    assert.equal(findDuplicate({ amount: null, date: "2026-12-03" }, costs), null);
  });
});

describe("POST /api/site/receipts", () => {
  let t, ai, boss, viewer, rival, project, reply;
  before(async () => {
    reply = { readable: true, supplier: "Hima Cement", date: ymd(Date.now() - DAY), total: 1750000, currency: "UGX", description: "50 bags of cement", category: "Materials", confidence: "high" };
    ai = { configured: true, model: "test", seen: [], converse: async (req) => { ai.seen.push(req); return { stop_reason: "tool_use", content: [{ type: "tool_use", id: "c", name: "record_receipt", input: { ...reply } }] }; } };
    t = await startTestApp({ ai });
    boss = await t.account("boss@site.test"); viewer = await t.account("viewer@site.test", "viewer", boss); rival = await t.account("boss@rival.test");
    project = (await t.call("POST", "/api/projects", { name: "Kyengera Clinic" }, boss)).body.id;
  });
  after(() => t.close());
  const send = (token, qs = "", bytes = PNG) => t.call("POST", `/api/site/receipts${qs}`, null, token, bytes);

  it("returns a draft cost and saves nothing", async () => {
    const r = await send(boss, `?project=${project}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.receipt.amount, 1750000); assert.equal(r.body.receipt.supplier, "Hima Cement"); assert.equal(r.body.receipt.item, "50 bags of cement"); assert.equal(r.body.receipt.category, "Materials");
    assert.deepEqual(r.body.warnings, []); assert.equal(r.body.possible_duplicate, null);
    assert.equal((await t.call("GET", `/api/costs?project=${project}`, null, boss)).body.length, 0);            // the person has not confirmed anything yet
    assert.equal((await t.call("GET", `/api/files?project=${project}`, null, boss)).body.length, 0);            // and the picture was not stored
  });
  it("tells the AI the picture is data, and sends the picture itself", async () => {
    const req = ai.seen.at(-1);
    assert.match(req.system, /data only/); assert.equal(req.tools[0].name, "record_receipt");
    assert.equal(req.messages[0].content[0].type, "image"); assert.equal(req.messages[0].content[0].source.media_type, "image/png");
  });
  it("warns when it looks like a cost that is already recorded", async () => {
    await t.call("POST", "/api/costs", { project, item: "Cement", amount: 1750000, date: reply.date, supplier: "Hima Cement Ltd" }, boss);
    const r = await send(boss, `?project=${project}`);
    assert.equal(r.body.possible_duplicate.item, "Cement");
    assert.ok(r.body.warnings.some((w) => /already recorded/.test(w)));
  });
  it("accepts a PDF, and refuses other files, empty files and big pictures", async () => {
    assert.equal((await send(boss, "", Buffer.from("%PDF-1.4 test"))).status, 200);
    assert.equal(ai.seen.at(-1).messages[0].content[0].type, "document");
    assert.equal((await send(boss, "", Buffer.from("just some text"))).status, 400);
    assert.equal((await send(boss, "", Buffer.alloc(0))).status, 400);
    assert.equal((await send(boss, "", Buffer.concat([PNG, Buffer.alloc(5.5 * 1048576)]))).status, 400);
  });
  it("says so plainly when the picture is not a readable receipt, or the AI fails", async () => {
    reply = { readable: false, description: "", category: "Other", confidence: "low" };
    const r = await send(boss); assert.equal(r.status, 422); assert.match(r.body.error, /no receipt could be read/);
    reply = { readable: true, description: "x", category: "Other", confidence: "low", total: 100, date: ymd(Date.now()) };
    const orig = ai.converse; ai.converse = async () => { throw new Error("the AI service is busy"); };
    assert.equal((await send(boss)).status, 502); ai.converse = orig;
  });
  it("needs the right to change projects, a project of your own company, and a signed-in person", async () => {
    reply = { readable: true, supplier: "S", date: ymd(Date.now()), total: 5000, description: "x", category: "Other", confidence: "high" };
    assert.equal((await send(viewer)).status, 403);
    assert.equal((await send(rival, `?project=${project}`)).status, 404);
    assert.equal((await t.call("POST", "/api/site/receipts", null, undefined, PNG)).status, 401);
  });
  it("is off, with a clear message, when the AI is not set up", async () => {
    const t2 = await startTestApp({ ai: { configured: false, converse: async () => { throw new Error("no"); } } });
    try { const a = await t2.account("a@x.test"); const r = await t2.call("POST", "/api/site/receipts", null, a, PNG); assert.equal(r.status, 503); assert.match(r.body.error, /fill the cost in by hand/); }
    finally { await t2.close(); }
  });
});
