import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { parseAmount, parsePercent, suggestItems, totals } from "../src/domain/bidCost.js";
import { normalise } from "../src/services/aiClient.js";
import { startTestApp } from "./support/testApp.js";

describe("reading amounts out of a notice", () => {
  it("finds the amount and currency however it is written", () => {
    assert.deepEqual(parseAmount("UGX 100,000 non-refundable"), { amount: 100000, currency: "UGX" });
    assert.deepEqual(parseAmount("a fee of USh 250,000/="), { amount: 250000, currency: "UGX" });
    assert.deepEqual(parseAmount("100,000/= UGX"), { amount: 100000, currency: "UGX" });
    assert.deepEqual(parseAmount("US$ 1,500.50"), { amount: 1500.5, currency: "USD" });
    assert.equal(parseAmount("a fee will be charged"), null);
    assert.equal(parseAmount("UGX 0"), null);
    assert.equal(parsePercent("Bid security of 2% of the bid price"), 2);
    assert.equal(parsePercent("two percent"), null);
    assert.equal(parsePercent("150%"), null);
  });
  it("keeps only sane numbers from the AI", () => {
    const n = normalise({ requirements: [], document_fee_amount: 100000, bid_security_amount: -5, bid_security_percent: 250, money_currency: "XYZ", site_visit_mandatory: "yes" });
    assert.equal(n.document_fee_amount, 100000); assert.equal(n.bid_security_amount, null); assert.equal(n.bid_security_percent, null); assert.equal(n.money_currency, null); assert.equal(n.site_visit_mandatory, null);
  });
});

describe("the cost lines a notice implies", () => {
  it("document fee, a fixed bid security and a mandatory site visit", () => {
    const items = suggestItems({ currency: "UGX" }, { document_fee: "UGX 100,000 non-refundable", bid_security: "UGX 5,000,000 bid security", site_visit: "12 Jan at the site, mandatory" });
    assert.deepEqual(items.map((i) => [i.kind, i.amount, i.refundable]), [["document_fee", 100000, false], ["bid_security", 5000000, true], ["guarantee_fee", null, false], ["site_visit", null, false]]);
    assert.match(items[3].note, /Mandatory/);
  });
  it("works a percentage security out from the tender's value, and says so; with no value it leaves the amount blank", () => {
    const a = suggestItems({ value: 400000000, currency: "UGX" }, { bid_security: "2% of the bid price" }).find((i) => i.kind === "bid_security");
    assert.equal(a.amount, 8000000); assert.match(a.note, /2% of the estimated tender value/);
    const b = suggestItems({}, { bid_security: "2% of the bid price" }).find((i) => i.kind === "bid_security");
    assert.equal(b.amount, null); assert.match(b.note, /once your price is known/);
  });
  it("adds nothing for a free tender with no security and no visit", () => assert.deepEqual(suggestItems({}, { document_fee: null }), []));
});

describe("totals", () => {
  it("are per currency, split into what comes back and what does not, and list unpriced lines", () => {
    const r = totals([
      { id: "1", kind: "document_fee", label: "Docs", amount: 100000, currency: "UGX", refundable: false, status: "paid" },
      { id: "2", kind: "bid_security", label: "Security", amount: 5000000, currency: "UGX", refundable: true, status: "estimated" },
      { id: "3", kind: "other", label: "Courier", amount: 50, currency: "USD", refundable: false, status: "estimated" },
      { id: "4", kind: "site_visit", label: "Visit", amount: null, currency: "UGX", refundable: false, status: "estimated" }]);
    assert.deepEqual(r.by_currency.UGX, { total: 5100000, refundable: 5000000, non_recoverable: 100000, paid: 100000, to_pay: 5000000 });
    assert.deepEqual(r.by_currency.USD, { total: 50, refundable: 0, non_recoverable: 50, paid: 0, to_pay: 50 });
    assert.deepEqual(r.unpriced.map((u) => u.id), ["4"]);
  });
});

describe("bid costs over HTTP", () => {
  let t, boss, viewer, other, tender;
  before(async () => {
    t = await startTestApp({});
    boss = await t.account("boss@acme.test"); viewer = await t.account("v@acme.test", "viewer", boss); other = await t.account("x@other.test");
    tender = (await t.call("POST", "/api/tenders", { title: "Kyengera Health Centre", value: 400000000, currency: "UGX" }, boss)).body;
    await t.db.query("UPDATE tenders SET ai_status = 'done', ai_summary = $1 WHERE id = $2", [JSON.stringify({ document_fee: "UGX 100,000", bid_security: "2% of the bid price", site_visit: "Mandatory visit on 12 January" }), tender.id]);
  });
  after(() => t.close());
  const url = (p = "") => `/api/tenders/${tender.id}/bid-costs${p}`;

  it("works the costs out from the notice, once, and totals them", async () => {
    const r = await t.call("POST", url("/suggest"), {}, boss);
    assert.equal(r.status, 200); assert.equal(r.body.added, 4);
    assert.equal(r.body.by_currency.UGX.total, 8100000); assert.equal(r.body.by_currency.UGX.refundable, 8000000); assert.equal(r.body.unpriced.length, 2);
    assert.equal((await t.call("POST", url("/suggest"), {}, boss)).body.added, 0);                        // not repeated
  });
  it("lets staff price a line, mark it paid and add their own", async () => {
    const visit = (await t.call("GET", url(), null, boss)).body.items.find((i) => i.kind === "site_visit");
    const a = await t.call("PATCH", `/api/bid_costs/${visit.id}`, { amount: 300000, status: "paid" }, boss);
    assert.equal(a.status, 200); assert.equal(a.body.by_currency.UGX.paid, 300000);
    const b = await t.call("POST", url(), { kind: "courier", label: "Courier to the buyer", amount: 40000, currency: "UGX" }, boss);
    assert.equal(b.status, 201); assert.equal(b.body.items.at(-1).refundable, false);
    const c = await t.call("POST", url(), { kind: "bid_security", label: "Extra security", amount: 1000, currency: "USD" }, boss);
    assert.equal(c.body.items.at(-1).refundable, true);                                                 // a cash security comes back unless said otherwise
  });
  it("checks what it is given", async () => {
    const bad = (b) => t.call("POST", url(), b, boss).then((r) => r.status);
    assert.equal(await bad({ kind: "bribe", label: "x" }), 400); assert.equal(await bad({ kind: "other", label: "x", amount: -1 }), 400);
    assert.equal(await bad({ kind: "other", label: "x", currency: "BTC" }), 400); assert.equal(await bad({ kind: "other", label: "" }), 400); assert.equal(await bad(["x"]), 400);
  });
  it("is private to the company, and read-only for people who do not work on the tender", async () => {
    assert.equal((await t.call("GET", url(), null, viewer)).body.can_edit, false);
    assert.equal((await t.call("POST", url("/suggest"), {}, viewer)).status, 403);
    assert.equal((await t.call("POST", url(), { kind: "other", label: "x" }, viewer)).status, 403);
    const any = (await t.call("GET", url(), null, boss)).body.items[0];
    assert.equal((await t.call("PATCH", `/api/bid_costs/${any.id}`, { amount: 1 }, viewer)).status, 403);
    assert.equal((await t.call("GET", url(), null, other)).status, 404);
    assert.equal((await t.call("PATCH", `/api/bid_costs/${any.id}`, { amount: 1 }, other)).status, 404);
    assert.equal((await t.call("DELETE", `/api/bid_costs/${any.id}`, null, other)).status, 404);
    assert.equal((await t.call("DELETE", `/api/bid_costs/${any.id}`, null, boss)).status, 200);
  });
});
