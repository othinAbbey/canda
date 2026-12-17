import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { startTestApp } from "./support/testApp.js";
import { createLimiter } from "../src/http/rateLimit.js";
import { clean } from "../src/domain/resources.js";

describe("the rate limiter", () => {
  it("blocks per key, says when it lifts, and can have a higher ceiling for a different key", () => {
    const l = createLimiter({ max: 3, windowMs: 60_000 });
    for (let i = 0; i < 3; i++) l.strike("a");
    assert.equal(l.blocked("a"), true); assert.equal(l.blocked("b"), false);
    assert.equal(l.blocked("a", 10), false);                                                  // the same hits are under a higher ceiling
    assert.ok(l.retryAfter("a") >= 1 && l.retryAfter("a") <= 60);
    l.clear("a"); assert.equal(l.blocked("a"), false);
  });
});

describe("sign-in limits do not lock out a whole shared address", () => {
  let t, boss;
  before(async () => { t = await startTestApp({}); boss = await t.account("boss@acme.test"); });
  after(() => t.close());
  const login = (email, password) => t.call("POST", "/api/auth/login", { email, password });

  it("locks the guessed account, not every other person on the same connection", async () => {
    let last;
    for (let i = 0; i < 11; i++) last = await login("boss@acme.test", "wrong-password-1");
    assert.equal(last.status, 429);
    assert.ok(Number(last.headers.get("retry-after")) >= 1);                                  // the device is told how long to wait
    assert.match(last.body.error, /minute/);
    const other = await login("someone.else@acme.test", "wrong-password-1");                 // same address, different account
    assert.equal(other.status, 401);
  });
});

describe("injection and script safety", () => {
  let t, boss;
  before(async () => { t = await startTestApp({}); boss = await t.account("boss@acme.test"); });
  after(() => t.close());

  it("treats SQL in any input as plain text", async () => {
    const evil = "x'; DROP TABLE tenders; --";
    assert.equal((await t.call("POST", "/api/auth/login", { email: evil, password: evil })).status, 401);
    const made = await t.call("POST", "/api/tenders", { title: evil, status: "interested" }, boss);
    assert.equal(made.status, 201);
    const found = await t.call("GET", `/api/tenders?status=${encodeURIComponent(evil)}`, null, boss);
    assert.ok(found.status < 500);
    const all = await t.call("GET", "/api/tenders", null, boss);
    assert.equal(all.body.find((x) => x.id === made.body.id).title, evil);                    // stored as text, and the table still exists
    assert.ok((await t.call("GET", `/api/boq?limit=${encodeURIComponent("1; DROP TABLE boq_jobs")}`, null, boss)).status < 500);
  });

  it("only accepts web addresses that start with https for a tender's link", async () => {
    for (const url of ["javascript:alert(1)", "data:text/html,<script>alert(1)</script>", "vbscript:x", "//evil.test", "ftp://x.test/a", "http://insecure.test/n"]) {
      assert.equal((await t.call("POST", "/api/tenders", { title: "T", url }, boss)).status, 400, url);
    }
    assert.equal((await t.call("POST", "/api/tenders", { title: "T", url: "https://www.egpuganda.go.ug/notice/1" }, boss)).status, 201);
  });

  it("sends safe headers with every API answer", async () => {
    const r = await t.call("GET", "/api/health");
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    assert.match(r.headers.get("content-security-policy"), /default-src 'none'/);
    assert.equal(r.headers.get("referrer-policy"), "no-referrer");
  });
});

describe("data validation on records", () => {
  let t, boss, project;
  before(async () => { t = await startTestApp({}); boss = await t.account("boss@acme.test"); project = (await t.call("POST", "/api/projects", { name: "P" }, boss)).body.id; });
  after(() => t.close());
  const post = (path, body) => t.call("POST", path, body, boss);

  it("refuses impossible dates and dates out of order", async () => {
    for (const start of ["2026-02-30", "2026-13-01", "0001-01-01", "2026-1-5"]) assert.equal((await post("/api/projects", { name: "X", start })).status, 400, start);
    assert.equal((await post("/api/projects", { name: "X", start: "2026-06-01", end: "2026-05-01" })).status, 400);
    assert.equal((await post("/api/projects", { name: "X", start: "2026-02-28", end: "2026-03-01" })).status, 201);
  });
  it("refuses numbers that make no sense", async () => {
    const cost = (amount) => post("/api/costs", { project, item: "Cement", amount });
    for (const a of [-5, "abc", true, [5], {}, 1e15, Infinity]) assert.equal((await cost(a)).status, 400, String(JSON.stringify(a)));
    assert.equal((await cost("1,500")).status, 201);                                          // a typed thousands separator is understood
    assert.equal((await post("/api/tasks", { project, title: "T", percent: 150 })).status, 400);
    assert.equal((await post("/api/tasks", { project, title: "T", percent: 40 })).status, 201);
    assert.equal((await post("/api/logs", { project, work: "x", workers: -3 })).status, 400);
  });
  it("refuses text that is the wrong shape or far too long, and strips control characters", async () => {
    assert.equal((await post("/api/projects", { name: { a: 1 } })).status, 400);
    assert.equal((await post("/api/projects", { name: "x".repeat(201) })).status, 400);
    assert.equal((await post("/api/logs", { project, work: "x".repeat(5001) })).status, 400);
    assert.equal((await post("/api/logs", { project, work: "y".repeat(4000) })).status, 201);   // free-text fields may be long
    const ok = await post("/api/projects", { name: "Clean\u0000 name\u0007" });
    assert.equal(ok.body.name, "Clean name");
    assert.throws(() => clean("suppliers", { name: "S", phone: "call me maybe" }), /phone/);
    assert.equal(clean("suppliers", { name: "S", phone: "+256 700 123456" }).phone, "+256 700 123456");
  });
});

describe("what the API tells the outside world", () => {
  let t, boss;
  before(async () => { t = await startTestApp({}); boss = await t.account("boss@acme.test"); });
  after(() => t.close());

  it("private data is never stored by shared caches or kept by the browser", async () => {
    for (const [path, token] of [["/api/me", boss], ["/api/projects", boss], ["/api/health", undefined]]) {
      const r = await t.call("GET", path, null, token);
      assert.equal(r.headers.get("cache-control"), "private, no-store", path);
      assert.equal(r.headers.get("vary"), "Origin", path);
    }
  });
  it("names no server software, framework or version, and no tracing or powered-by headers", async () => {
    const r = await t.call("GET", "/api/health");
    for (const h of ["server", "x-powered-by", "x-aspnet-version", "x-runtime", "via", "etag", "last-modified"]) assert.equal(r.headers.get(h), null, h);
    assert.equal(r.headers.get("x-frame-options"), "DENY");
  });
  it("answers an unknown path, a wrong method and a probe the same way: not found, with nothing to learn from it", async () => {
    const a = await t.call("GET", "/api/definitely-not-here");
    const b = await t.call("PUT", "/api/projects", {});                                      // the path exists, the method does not
    const c = await t.call("TRACE", "/api/projects").catch(() => ({ status: 0 }));
    assert.equal(a.status, 404); assert.equal(b.status, 404);
    assert.deepEqual(a.body, { error: "not found" }); assert.deepEqual(b.body, a.body);
    assert.equal(b.headers.get("allow"), null);
    assert.ok([404, 0, 501].includes(c.status));
  });
  it("only trusted origins get CORS permission, and the preflight answer can be remembered briefly", async () => {
    const pre = (origin) => fetch(`${t.base}/api/me`, { method: "OPTIONS", headers: { origin, "access-control-request-method": "GET" } });
    const ok = await pre("http://localhost:3000");
    assert.equal(ok.headers.get("access-control-allow-origin"), "http://localhost:3000");
    assert.equal(ok.headers.get("access-control-max-age"), "600");
    assert.equal(ok.headers.get("access-control-allow-credentials"), null);                 // no cookies are ever sent cross-site
    for (const bad of ["https://evil.example", "null", "http://localhost:3000.evil.example", "http://localhost:3001"]) {
      const r = await pre(bad); assert.equal(r.headers.get("access-control-allow-origin"), null, bad);
    }
    assert.equal(ok.headers.get("access-control-allow-origin") === "*", false);
  });
  it("errors never carry stack traces, file paths or database words", async () => {
    for (const [m, p, b] of [["POST", "/api/auth/login", "{bad"], ["GET", "/api/projects/%E0%A4%A", undefined], ["POST", "/api/auth/login", '{"email":{"$ne":1},"password":[1]}']]) {
      const r = await fetch(`${t.base}${p}`, { method: m, headers: { "content-type": "application/json" }, body: b });
      const text = await r.text();
      assert.equal(/\.js:\d+|node_modules|at \w+ \(|SQLITE|postgres|stack|\/var\/|[A-Z]:[\\/]/i.test(text), false, text.slice(0, 120));
      assert.ok(r.status < 500, `${p} -> ${r.status}`);
    }
  });
});
