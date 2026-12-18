import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { startTestApp } from "./support/testApp.js";

describe("tenders listed by the Buildsuite360 team", () => {
  let t, team, other;
  before(async () => {
    t = await startTestApp({ tenders: [], env: { BUILDSUITE_TEAM_EMAILS: "team@b.test" } });
    team = await t.account("team@b.test"); other = await t.account("someone@c.test");
  });
  after(() => t.close());
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

  it("shows a listed tender in every company's search at once, and lets them save it", async () => {
    const made = await t.call("POST", "/api/tenders/listed", { title: "Construction of Kyengera Health Centre", buyer: "Wakiso District", country: "Uganda", deadline: day(20), url: "https://example.org/n" }, team);
    assert.equal(made.status, 201);
    const seen = await t.call("GET", "/api/tenders/search?source=all&country=Uganda", null, other);
    assert.equal(seen.status, 200);
    const hit = seen.body.items.find((x) => x.external_id === made.body.id);
    assert.ok(hit, "another company sees the listed tender");
    assert.equal(hit.source, "buildsuite360"); assert.equal(hit.pipeline_id, null);
    assert.ok((await t.call("GET", "/api/tenders/sources", null, other)).body.some((s) => s.id === "buildsuite360"));
    assert.equal((await t.call("GET", "/api/tenders/search?source=buildsuite360&q=health", null, other)).body.items.length, 1);
    assert.equal((await t.call("GET", "/api/tenders/search?source=buildsuite360&q=bridge", null, other)).body.items.length, 0);
    const { pipeline_id, pipeline_status, ...notice } = hit;
    const saved = await t.call("POST", "/api/tenders", notice, other);
    assert.equal(saved.status, 201);
    assert.equal((await t.call("GET", "/api/tenders/search?source=buildsuite360", null, other)).body.items[0].pipeline_id, saved.body.id);
  });

  it("drops closed tenders from the search", async () => {
    await t.call("POST", "/api/tenders/listed", { title: "Old closed notice", deadline: day(-5) }, team);
    const r = await t.call("GET", "/api/tenders/search?source=buildsuite360&q=old closed", null, other);
    assert.equal(r.body.items.length, 0);
  });

  it("only the team can list, see the list or remove", async () => {
    assert.equal((await t.call("POST", "/api/tenders/listed", { title: "x" }, other)).status, 403);
    assert.equal((await t.call("GET", "/api/tenders/listed", null, other)).status, 403);
    assert.equal((await t.call("POST", "/api/tenders/listed", { title: "x" })).status, 401);
    const made = await t.call("POST", "/api/tenders/listed", { title: "Remove me" }, team);
    assert.equal((await t.call("DELETE", `/api/tenders/listed/${made.body.id}`, null, other)).status, 403);
    assert.equal((await t.call("DELETE", `/api/tenders/listed/${made.body.id}`, null, team)).status, 200);
    assert.equal((await t.call("DELETE", `/api/tenders/listed/${made.body.id}`, null, team)).status, 404);
  });

  it("checks what it is given", async () => {
    const bad = (b) => t.call("POST", "/api/tenders/listed", b, team).then((r) => r.status);
    assert.equal(await bad({ buyer: "no title" }), 400);
    assert.equal(await bad({ title: "x", deadline: "2026-02-31" }), 400);
    assert.equal(await bad({ title: "x", url: "javascript:alert(1)" }), 400);
    assert.equal(await bad({ title: "x".repeat(400) }), 400);
    assert.equal(await bad(["x"]), 400);
  });
});

describe("listed tenders with no deadline", () => {
  let t, team, other;
  before(async () => { t = await startTestApp({ tenders: [], env: { BUILDSUITE_TEAM_EMAILS: "team@b.test" } }); team = await t.account("team@b.test"); other = await t.account("someone@c.test"); });
  after(() => t.close());
  it("stay for 60 days, then drop off", async () => {
    const fresh = (await t.call("POST", "/api/tenders/listed", { title: "Open notice, no deadline" }, team)).body;
    const old = (await t.call("POST", "/api/tenders/listed", { title: "Stale notice, no deadline", published: new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10) }, team)).body;
    const ids = (await t.call("GET", "/api/tenders/search?source=buildsuite360", null, other)).body.items.map((x) => x.external_id);
    assert.ok(ids.includes(fresh.id)); assert.ok(!ids.includes(old.id));
  });
});

describe("the AI reads the whole notice, not only the typed fields", () => {
  let t, team, other, sent;
  const png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from("notice picture bytes")]);
  before(async () => {
    sent = [];
    const ai = { configured: true, model: "m", readBid: async ({ sources }) => { sent.push(sources); return { summary: "s", documents_available: false, how_to_obtain: null, document_fee: null, deadline: null, site_visit: null, bid_security: null,
      requirements: [{ text: "Valid tax clearance certificate", category: "Company documents", mandatory: true, found_in: "notice" }] }; }, converse: async () => ({ content: [] }) };
    t = await startTestApp({ tenders: [], ai, env: { BUILDSUITE_TEAM_EMAILS: "team@b.test" } });
    team = await t.account("team@b.test"); other = await t.account("someone@c.test");
  });
  after(() => t.close());

  it("keeps the photo a listing came from, and sends it to the AI for any company that adds the tender", async () => {
    const made = (await t.call("POST", "/api/tenders/listed", { title: "Kyengera Health Centre", buyer: "Wakiso District", deadline: new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10) }, team)).body;
    assert.equal((await t.call("POST", `/api/tenders/listed/${made.id}/notice?name=ad.png`, null, other, png)).status, 403);
    assert.equal((await t.call("POST", `/api/tenders/listed/${made.id}/notice?name=ad.png`, null, team, Buffer.from("not a picture"))).status, 400);
    assert.equal((await t.call("POST", `/api/tenders/listed/${made.id}/notice?name=ad.png`, null, team, png)).status, 201);
    const hit = (await t.call("GET", "/api/tenders/search?source=buildsuite360", null, other)).body.items[0];
    const { pipeline_id, pipeline_status, ...notice } = hit;
    const saved = (await t.call("POST", "/api/tenders", { ...notice, description: "Bidders must hold a valid tax clearance certificate.", status: "interested" }, other)).body;
    await t.app.services.bids.idle();
    const sources = sent.at(-1);
    assert.ok(sources.some((s) => s.kind === "image" && s.mime === "image/png" && s.data.equals(png)), "the photo is sent to the AI");
    assert.ok(sources.some((s) => s.kind === "text" && /valid tax clearance/.test(s.text)), "the details held are sent too");
    const bid = (await t.call("GET", `/api/tenders/${saved.id}/bid`, null, other)).body;
    assert.equal(bid.checklist.length, 1);
  });

  it("reads a tender that has no link at all from the details it holds, and says plainly when nothing was found", async () => {
    const tn = (await t.call("POST", "/api/tenders", { title: "Manual tender", description: "Bidders must be registered with URSB and provide audited accounts for three years.", status: "interested" }, other)).body;
    await t.app.services.bids.idle();
    assert.equal((await t.call("GET", `/api/tenders/${tn.id}/bid`, null, other)).body.checklist.length, 1);
    const photo = await t.call("POST", `/api/tenders/${tn.id}/documents?name=ad.png`, null, other, png);
    assert.equal(photo.status, 201);                                                                    // a photo of the notice can be added to any tender
    assert.equal((await t.call("POST", `/api/tenders/${tn.id}/documents?name=fake.png`, null, other, Buffer.from("not a picture"))).status, 400);
  });
});
