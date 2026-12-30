import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import { startTestApp } from "./support/testApp.js";
import { signToken } from "../src/auth/tokens.js";
import { planChunks, safeUploadUrl, seal, sniffVideo, unseal } from "../src/domain/tiktok.js";

const MB = 1048576;
const KEY = "k".repeat(40);
/** A made-up MP4: just enough bytes for the type check. */
const mp4 = (size) => { const b = Buffer.alloc(size, 7); b.writeUInt32BE(24, 0); b.write("ftypisom", 4, "latin1"); return b; };

/** A stand-in for TikTok's API on this machine: records what it was asked and answers as TikTok does. */
async function standIn() {
  const s = { calls: [], puts: [], mode: {}, port: 0 };
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks), url = new URL(req.url, "http://x");
    s.calls.push({ method: req.method, path: url.pathname, auth: req.headers.authorization, body: req.headers["content-type"]?.includes("json") ? JSON.parse(body.toString() || "{}") : Object.fromEntries(new URLSearchParams(body.toString())), query: url.search });
    const send = (status, o) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    if (url.pathname === "/v2/oauth/token/") {
      const f = Object.fromEntries(new URLSearchParams(body.toString()));
      if (f.grant_type === "refresh_token") return send(200, { access_token: "ACCESS-2", expires_in: 86400, refresh_token: "REFRESH-2", refresh_expires_in: 31536000, open_id: "OPEN1", scope: "user.info.basic,video.upload" });
      if (f.code === "bad") return send(400, { error: "invalid_grant", error_description: "secret details" });
      return send(200, { access_token: "ACCESS-1", expires_in: 86400, refresh_token: "REFRESH-1", refresh_expires_in: 31536000, open_id: "OPEN1", scope: f.code === "noscope" ? "user.info.basic" : "user.info.basic,video.upload", token_type: "Bearer" });
    }
    if (url.pathname === "/v2/user/info/") return send(200, { data: { user: { open_id: "OPEN1", display_name: "Buildsuite360 UG" } }, error: { code: "ok" } });
    if (url.pathname === "/v2/oauth/revoke/") return send(200, {});
    if (url.pathname === "/v2/post/publish/inbox/video/init/") {
      if (s.mode.initError) return send(200, { error: { code: s.mode.initError, message: "x" } });
      return send(200, { data: { publish_id: `v_inbox_file~v2.${s.calls.length}`, upload_url: s.mode.badUrl ? "http://169.254.169.254/latest" : `http://127.0.0.1:${s.port}/upload/${s.calls.length}` }, error: { code: "ok", message: "" } });
    }
    if (url.pathname.startsWith("/upload/")) { s.puts.push({ type: req.headers["content-type"], range: req.headers["content-range"], size: body.length }); return send(s.mode.putStatus || 206, {}); }
    if (url.pathname === "/v2/post/publish/status/fetch/") return send(200, { data: s.mode.status || { status: "PROCESSING_UPLOAD" }, error: { code: "ok" } });
    send(404, {});
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  s.port = server.address().port; s.base = `http://127.0.0.1:${s.port}`;
  s.close = () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); });
  return s;
}

describe("TikTok: send advert videos to the team's inbox as drafts", () => {
  let tt, t, team, viewer, boss;
  const keys = (base) => ({ TIKTOK_CLIENT_KEY: "ck_test", TIKTOK_CLIENT_SECRET: "cs_SECRET", TIKTOK_TOKEN_KEY: KEY, TIKTOK_API_BASE: base, TIKTOK_RETURN_URL: "http://localhost:3000/pm/social", TIKTOK_MAX_UPLOAD_MB: "30", TIKTOK_DAILY_LIMIT: "6" });
  const stateOf = async (token) => new URL((await t.call("POST", "/api/social/tiktok/connect", null, token)).body.url).searchParams.get("state");
  const callback = async (q) => { const r = await fetch(`${t.base}/api/social/tiktok/callback?${new URLSearchParams(q)}`, { redirect: "manual" }); return { status: r.status, location: r.headers.get("location") }; };
  const send = (bytes, token = team, q = "name=ad.mp4") => t.call("POST", `/api/social/tiktok/drafts?${q}`, null, token, bytes);
  const connect = async () => (await callback({ code: "good", state: await stateOf(team) })).location;

  before(async () => {
    tt = await standIn();
    t = await startTestApp({ env: { BUILDSUITE_TEAM_EMAILS: "team@buildsuite.test", ...keys(tt.base) } });
    team = await t.account("team@buildsuite.test");
    viewer = await t.account("viewer@buildsuite.test", "viewer", team);
    boss = await t.account("boss@acme.test");
  });
  after(async () => { await t.close(); await tt.close(); });

  it("is for the Buildsuite360 team only", async () => {
    for (const [m, p] of [["GET", "/api/social/tiktok"], ["POST", "/api/social/tiktok/connect"], ["POST", "/api/social/tiktok/disconnect"], ["POST", "/api/social/tiktok/drafts?name=a.mp4"]]) {
      assert.equal((await t.call(m, p, null, viewer, m === "POST" ? mp4(100) : undefined)).status, 403, p);
      assert.equal((await t.call(m, p, null, boss, m === "POST" ? mp4(100) : undefined)).status, 403, p);
      assert.equal((await t.call(m, p)).status, 401, p);
    }
    const s = (await t.call("GET", "/api/social/tiktok", null, team)).body;
    assert.deepEqual([s.configured, s.connected], [true, false]);
  });

  it("says plainly when the server has no TikTok keys, and sends nothing", async () => {
    const bare = await startTestApp({ env: { BUILDSUITE_TEAM_EMAILS: "team@buildsuite.test" } });
    try {
      const tk = await bare.account("team@buildsuite.test");
      assert.equal((await bare.call("GET", "/api/social/tiktok", null, tk)).body.configured, false);
      assert.equal((await bare.call("POST", "/api/social/tiktok/connect", null, tk)).status, 409);
      assert.equal((await bare.call("POST", "/api/social/tiktok/drafts?name=a.mp4", null, tk, mp4(100))).status, 409);
    } finally { await bare.close(); }
  });

  it("a token key shorter than 32 characters counts as not set up", async () => {
    const weak = await startTestApp({ env: { BUILDSUITE_TEAM_EMAILS: "team@buildsuite.test", ...keys(tt.base), TIKTOK_TOKEN_KEY: "short" } });
    try { assert.equal((await weak.call("GET", "/api/social/tiktok", null, await weak.account("team@buildsuite.test"))).body.configured, false); } finally { await weak.close(); }
  });

  it("the sign-in address asks only to send drafts, and never contains the app secret", async () => {
    const { url } = (await t.call("POST", "/api/social/tiktok/connect", null, team)).body;
    const u = new URL(url);
    assert.equal(u.origin + u.pathname, "https://www.tiktok.com/v2/auth/authorize/");
    assert.equal(u.searchParams.get("client_key"), "ck_test");
    assert.equal(u.searchParams.get("scope"), "user.info.basic,video.upload");     // no video.publish: nothing here can post by itself
    assert.equal(u.searchParams.get("redirect_uri"), "https://api.buildsuite360.org/api/social/tiktok/callback");
    assert.ok(!url.includes("cs_SECRET") && !url.includes(KEY));
  });

  it("refuses a return from TikTok that was not started by a signed-in team member", async () => {
    const bad = [{ code: "good" }, { code: "good", state: "nonsense" }, { code: "good", state: signToken({ purpose: "tiktok", uid: "nobody" }, "test-secret", 1) },
      { code: "good", state: signToken({ purpose: "tiktok", uid: "x" }, "wrong-secret", 1) }, { code: "good", state: signToken({ purpose: "login", uid: "x" }, "test-secret", 1) },
      { code: "good", state: signToken({ purpose: "tiktok", uid: "x" }, "test-secret", -1) }, { error: "access_denied", state: await stateOf(team) }];
    const me = (await t.call("GET", "/api/me", null, viewer)).body.id;
    bad.push({ code: "good", state: signToken({ purpose: "tiktok", uid: me }, "test-secret", 1) });          // a real account, but not on the team
    const before = tt.calls.length;
    for (const q of bad) { const r = await callback(q); assert.equal(r.status, 302); assert.equal(r.location, "http://localhost:3000/pm/social?tiktok=error"); }
    assert.equal(tt.calls.length, before, "TikTok was never asked for tokens");
    assert.equal((await t.call("GET", "/api/social/tiktok", null, team)).body.connected, false);
  });

  it("does not connect an account that did not allow sending drafts", async () => {
    const r = await callback({ code: "noscope", state: await stateOf(team) });
    assert.match(r.location, /tiktok=error/);
    assert.equal((await t.call("GET", "/api/social/tiktok", null, team)).body.connected, false);
    assert.match(r.location, /^http:\/\/localhost:3000\//);
    assert.equal((await callback({ code: "bad", state: await stateOf(team) })).location.endsWith("tiktok=error"), true);
  });

  it("connects, keeps the tokens only encrypted, and never shows them", async () => {
    assert.equal(await connect(), "http://localhost:3000/pm/social?tiktok=connected");
    const ex = tt.calls.find((c) => c.path === "/v2/oauth/token/" && c.body.code === "good");
    assert.equal(ex.body.client_secret, "cs_SECRET");                    // the secret is used by the server, to TikTok only
    const [row] = await t.db.query("SELECT * FROM tiktok_account");
    assert.ok(!row.access_sealed.includes("ACCESS-1") && !row.refresh_sealed.includes("REFRESH-1"));
    assert.equal(unseal(row.access_sealed, KEY), "ACCESS-1");
    assert.equal(unseal(row.refresh_sealed, KEY), "REFRESH-1");
    assert.equal(unseal(row.access_sealed, "x".repeat(40)), null);
    const s = (await t.call("GET", "/api/social/tiktok", null, team)).body;
    assert.equal(s.connected, true); assert.equal(s.account.name, "Buildsuite360 UG");
    const text = JSON.stringify(s);
    for (const secret of ["ACCESS-1", "REFRESH-1", "cs_SECRET", row.access_sealed, "OPEN1"]) assert.ok(!text.includes(secret), `leaked ${secret}`);
  });

  it("only takes real videos, and nothing past the size limit", async () => {
    assert.equal((await send(Buffer.from("just some text, not a video at all"))).status, 400);
    assert.equal((await send(Buffer.alloc(0))).status, 400);
    assert.equal((await send(Buffer.concat([Buffer.from("%PDF-1.4 "), Buffer.alloc(100)]))).status, 400);
    assert.equal((await send(mp4(31 * MB))).status, 413);
    assert.equal((await send(mp4(5000), team, "name=ad.mp4&post=nope")).status, 404);
  });

  it("sends a small video whole, to the inbox, as the connected account", async () => {
    const n = tt.calls.length; tt.puts.length = 0;
    const r = await send(mp4(5000), team, "name=my%20advert.mp4");
    assert.equal(r.status, 201); assert.equal(r.body.status, "processing"); assert.equal(r.body.filename, "my advert.mp4");
    const init = tt.calls.slice(n).find((c) => c.path === "/v2/post/publish/inbox/video/init/");
    assert.equal(init.auth, "Bearer ACCESS-1");
    assert.deepEqual(init.body.source_info, { source: "FILE_UPLOAD", video_size: 5000, chunk_size: 5000, total_chunk_count: 1 });
    assert.deepEqual(tt.puts, [{ type: "video/mp4", range: "bytes 0-4999/5000", size: 5000 }]);
    assert.ok(!JSON.stringify(r.body).includes("v_inbox"), "TikTok's own ids stay on the server");
  });

  it("sends a big video in chunks that add up exactly", async () => {
    tt.puts.length = 0;
    const size = 25 * MB + 123, r = await send(mp4(size));
    assert.equal(r.status, 201);
    assert.deepEqual(tt.puts.map((p) => p.range), [`bytes 0-${10 * MB - 1}/${size}`, `bytes ${10 * MB}-${size - 1}/${size}`]);
    assert.equal(tt.puts.reduce((a, p) => a + p.size, 0), size);
  });

  it("a failed send is recorded, and says so", async () => {
    tt.mode.putStatus = 500;
    const r = await send(mp4(5000));
    tt.mode.putStatus = null;
    assert.equal(r.status, 502);
    const last = (await t.db.query("SELECT * FROM tiktok_uploads ORDER BY created DESC"))[0];
    assert.equal(last.status, "failed");
  });

  it("will not call an upload address that is not a public https address", async () => {
    tt.mode.badUrl = true; tt.puts.length = 0;
    const r = await send(mp4(5000));
    tt.mode.badUrl = false;
    assert.equal(r.status, 502); assert.equal(tt.puts.length, 0);
    for (const bad of ["http://upload.tiktokapis.com/x", "https://127.0.0.1/x", "https://localhost/x", "https://10.0.0.5/x", "https://[::1]/x", "https://db.internal/x", "https://u:p@open-upload.tiktokapis.com/x", "ftp://a.com/x", "nonsense"]) assert.equal(safeUploadUrl(bad, tt.base), null, bad);
    assert.ok(safeUploadUrl("https://open-upload.tiktokapis.com/video/?upload_id=1", tt.base));
  });

  it("turns TikTok's refusals into short plain messages", async () => {
    tt.mode.initError = "spam_risk_too_many_pending_share";
    const a = await send(mp4(5000)); assert.equal(a.status, 429); assert.match(a.body.error, /unfinished drafts/);
    tt.mode.initError = "access_token_invalid";
    const b = await send(mp4(5000)); assert.equal(b.status, 409); assert.match(b.body.error, /Connect TikTok again/);
    tt.mode.initError = "something_new_with_secret_details";
    const c = await send(mp4(5000)); assert.equal(c.status, 502); assert.ok(!c.body.error.includes("secret_details") || c.body.error.length < 90);
    tt.mode.initError = null;
  });

  it("checks how a sent video is getting on, and keeps the answer", async () => {
    const id = (await t.db.query("SELECT id FROM tiktok_uploads WHERE status = 'processing' ORDER BY created"))[0].id;
    assert.equal((await t.call("GET", `/api/social/tiktok/drafts/${id}`, null, team)).body.status, "processing");
    tt.mode.status = { status: "SEND_TO_USER_INBOX" };
    assert.equal((await t.call("GET", `/api/social/tiktok/drafts/${id}`, null, team)).body.status, "in_inbox");
    tt.mode.status = { status: "FAILED", fail_reason: "file_format_check_failed" };
    const id2 = (await t.db.query("SELECT id FROM tiktok_uploads WHERE status = 'processing' ORDER BY created"))[0].id;
    const f = (await t.call("GET", `/api/social/tiktok/drafts/${id2}`, null, team)).body;
    assert.equal(f.status, "failed"); assert.equal(f.fail_reason, "file_format_check_failed");
    tt.mode.status = null;
    assert.equal((await t.call("GET", `/api/social/tiktok/drafts/${id}`, null, viewer)).status, 403);
    assert.equal((await t.call("GET", "/api/social/tiktok/drafts/nope", null, team)).status, 404);
  });

  it("refreshes the sign-in before it runs out, and keeps the new tokens encrypted", async () => {
    await t.db.query("UPDATE tiktok_account SET access_expires = $1", [new Date(Date.now() + 60_000).toISOString()]);
    const n = tt.calls.length, r = await send(mp4(5000));
    assert.equal(r.status, 201);
    const calls = tt.calls.slice(n);
    assert.equal(calls.find((c) => c.path === "/v2/oauth/token/").body.refresh_token, "REFRESH-1");
    assert.equal(calls.find((c) => c.path === "/v2/post/publish/inbox/video/init/").auth, "Bearer ACCESS-2");
    const [row] = await t.db.query("SELECT * FROM tiktok_account");
    assert.equal(unseal(row.access_sealed, KEY), "ACCESS-2"); assert.equal(unseal(row.refresh_sealed, KEY), "REFRESH-2");
  });

  it("only sends the video of an approved post", async () => {
    const day = new Date(Date.now() + 40 * 86400000).toISOString().slice(0, 10), at = new Date().toISOString();
    await t.db.query("INSERT INTO social_posts (id, created, day, status, items, caption) VALUES ('p_draft', $1, $2, 'draft', '[]', 'c')", [at, day]);
    assert.equal((await send(mp4(5000), team, "name=a.mp4&post=p_draft")).status, 400);
    await t.db.query("UPDATE social_posts SET status = 'approved' WHERE id = 'p_draft'");
    const r = await send(mp4(5000), team, "name=a.mp4&post=p_draft");
    assert.equal(r.status, 201); assert.equal(r.body.post, "p_draft");
  });

  it("limits how many videos go out in a day", async () => {
    const codes = []; for (let i = 0; i < 4; i++) codes.push((await send(mp4(5000))).status);
    assert.ok(codes.includes(429), `got ${codes}`);
    const n = Number((await t.db.query("SELECT COUNT(*) AS n FROM tiktok_uploads"))[0].n);
    assert.ok(n <= 9, `${n} rows`);
  });

  it("disconnecting withdraws the sign-in at TikTok and forgets the tokens", async () => {
    assert.equal((await t.call("POST", "/api/social/tiktok/disconnect", null, viewer)).status, 403);
    const n = tt.calls.length;
    assert.equal((await t.call("POST", "/api/social/tiktok/disconnect", null, team)).body.connected, false);
    assert.equal(tt.calls.slice(n).find((c) => c.path === "/v2/oauth/revoke/").body.token, "ACCESS-2");
    assert.equal((await t.db.query("SELECT * FROM tiktok_account")).length, 0);
    assert.equal((await send(mp4(5000))).status, 409);
  });

  it("the helpers: video types, chunk plans, sealing", () => {
    assert.equal(sniffVideo(mp4(100)).mime, "video/mp4");
    const mov = mp4(100); mov.write("qt  ", 8, "latin1"); assert.equal(sniffVideo(mov).ext, "mov");
    assert.equal(sniffVideo(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, ...Array(20).fill(0)])).mime, "video/webm");
    assert.equal(sniffVideo(Buffer.alloc(100)), null);
    for (const size of [1, 4999999, 5 * MB, 9 * MB, 10 * MB, 10 * MB + 1, 19 * MB, 20 * MB - 1, 20 * MB, 79 * MB]) {
      const p = planChunks(size); let next = 0;
      for (let i = 0; i < p.total; i++) { const { start, end } = p.range(i); assert.equal(start, next); next = end + 1; }
      assert.equal(next, size, `size ${size}`);
      if (p.total > 1) assert.ok(p.chunk >= 5 * MB && p.chunk <= 64 * MB);
    }
    const s = seal("hello", KEY);
    assert.equal(unseal(s, KEY), "hello"); assert.notEqual(seal("hello", KEY), s);            // a fresh random value each time
    assert.equal(unseal(s.slice(0, -2) + "AA", KEY), null);                                    // tampering is detected
  });
});
