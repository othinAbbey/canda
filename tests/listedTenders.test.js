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
