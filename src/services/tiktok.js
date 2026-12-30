import { HttpError, ValidationError, notFound } from "../errors.js";
import { isTeam } from "../auth/team.js";
import { signToken, verifyToken } from "../auth/tokens.js";
import { newId, now } from "../ids.js";
import { one } from "../db/index.js";
import * as D from "../domain/tiktok.js";

const AUTHORIZE = "https://www.tiktok.com/v2/auth/authorize/";
const SCOPE = "user.info.basic,video.upload";               // video.upload = "send to the inbox as a draft"; nothing here can publish by itself
const STATE_MINUTES = 10;
const FIVE_MIN = 5 * 60_000;
const iso = (ms) => new Date(ms).toISOString();

/**
 * Sends the team's finished advert videos to its TikTok inbox as DRAFTS. A person opens the TikTok app, adds the caption and
 * presses Post: the app never publishes by itself. Everything sensitive stays here: the TikTok app secret, the stored tokens
 * (encrypted), and every call to TikTok. The browser can only ask to connect, send a video, check it, or disconnect.
 */
export function createTiktok({ db, users, audit, config, secret, clock = () => Date.now(), fetchImpl = (...a) => fetch(...a) }) {
  const T = config.tiktok;
  const configured = !!(T.clientKey && T.clientSecret && T.tokenKey.length >= 32);
  const maxBytes = T.maxUploadMb * 1048576;
  const account = () => one(db, "SELECT * FROM tiktok_account ORDER BY created DESC LIMIT 1");
  const team = (actor) => { if (!isTeam(actor, config)) throw new HttpError(403, "only the Buildsuite360 team can do this"); };
  const ready = () => { if (!configured) throw new HttpError(409, "TikTok is not set up on the server yet: the owner must add the TikTok app keys (see docs/API.md)"); };
  const pub = (u) => u && { id: u.id, created: u.created, filename: u.filename, size: Number(u.size), status: u.status, fail_reason: u.fail_reason || null, post: u.post || null };

  /** A call to TikTok. A refused call becomes our own short message: TikTok's text and any token never reach the browser or the log. */
  async function call(path, { token, json, form } = {}) {
    let res;
    try {
      res = await fetchImpl(`${T.apiBase}${path}`, { method: "POST", signal: AbortSignal.timeout(30_000),
        headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": form ? "application/x-www-form-urlencoded" : "application/json; charset=UTF-8" },
        body: form ? new URLSearchParams(form).toString() : JSON.stringify(json ?? {}) });
    } catch { throw new HttpError(502, "TikTok did not answer; try again in a moment"); }
    const body = await res.json().catch(() => ({}));
    const code = String(body?.error?.code ?? body?.error ?? (res.ok ? "ok" : `http_${res.status}`));
    if (!res.ok || (code !== "ok" && code !== "")) {
      console.warn(`[tiktok] ${path} -> ${res.status} ${D.cleanText(code, 60)}`);
      if (/access_token|invalid_grant|scope_not_authorized|invalid_token|expired/i.test(code)) throw new HttpError(409, "TikTok sign-in has expired or was withdrawn: press Connect TikTok again");
      if (/too_many_pending|spam_risk/i.test(code)) throw new HttpError(429, "TikTok allows only a few unfinished drafts at once: finish or delete some in the TikTok app, then try again");
      if (/rate_limit/i.test(code)) throw new HttpError(429, "TikTok is limiting requests right now; try again in a few minutes");
      if (/file_format|video_pull|duration|size/i.test(code)) throw new HttpError(422, "TikTok did not accept this video (format, size or length); make it again with Chrome or Edge");
      throw new HttpError(502, `TikTok refused the request (${D.cleanText(code, 40) || "error"})`);
    }
    return body;
  }

  /** A usable access token, refreshed first if it ends within 5 minutes. */
  async function accessToken(acct) {
    if (new Date(acct.access_expires).getTime() - clock() > FIVE_MIN) { const t = D.unseal(acct.access_sealed, T.tokenKey); if (t) return t; }
    const refresh = new Date(acct.refresh_expires).getTime() > clock() ? D.unseal(acct.refresh_sealed, T.tokenKey) : null;
    if (!refresh) throw new HttpError(409, "TikTok sign-in has expired: press Connect TikTok again");
    const r = await call("/v2/oauth/token/", { form: { client_key: T.clientKey, client_secret: T.clientSecret, grant_type: "refresh_token", refresh_token: refresh } });
    if (!r.access_token) throw new HttpError(409, "TikTok sign-in has expired: press Connect TikTok again");
    await store(acct.open_id, r, acct.display_name, acct.connected_by);
    return r.access_token;
  }

  async function store(openId, r, displayName, userId) {
    const t = clock();
    const row = [openId, D.seal(r.access_token, T.tokenKey), iso(t + Number(r.expires_in || 86400) * 1000), D.seal(r.refresh_token, T.tokenKey), iso(t + Number(r.refresh_expires_in || 31536000) * 1000)];
    await db.query("DELETE FROM tiktok_account WHERE open_id <> $1", [openId]);                  // one connected account at a time
    const have = await one(db, "SELECT open_id FROM tiktok_account WHERE open_id = $1", [openId]);
    if (have) await db.query("UPDATE tiktok_account SET access_sealed = $2, access_expires = $3, refresh_sealed = $4, refresh_expires = $5, scope = $6, display_name = $7, updated = $8, connected_by = $9 WHERE open_id = $1", [...row, String(r.scope || SCOPE), displayName, iso(t), userId]);
    else await db.query("INSERT INTO tiktok_account (open_id, created, updated, connected_by, display_name, scope, access_sealed, access_expires, refresh_sealed, refresh_expires) VALUES ($1,$2,$2,$3,$4,$5,$6,$7,$8,$9)", [openId, iso(t), userId, displayName, String(r.scope || SCOPE), row[1], row[2], row[3], row[4]]);
  }

  return {
    configured, maxBytes,

    /** What the page shows: whether TikTok is set up, who is connected, and the latest videos sent. Never a token. */
    async status(actor) {
      team(actor);
      if (!configured) return { configured: false, connected: false };
      const a = await account();
      const recent = await db.query("SELECT * FROM tiktok_uploads ORDER BY created DESC LIMIT 5");
      return { configured: true, connected: !!a, account: a ? { name: a.display_name || "TikTok account", connected: a.created, expired: new Date(a.refresh_expires).getTime() <= clock() } : null, uploads: recent.map(pub) };
    },

    /** The TikTok sign-in address for this person. "state" is signed, tied to them, and good for 10 minutes. */
    async connectUrl(actor) {
      team(actor); ready();
      const state = signToken({ purpose: "tiktok", uid: actor.id }, secret, STATE_MINUTES / 60);
      const q = new URLSearchParams({ client_key: T.clientKey, scope: SCOPE, response_type: "code", redirect_uri: T.redirectUri, state });
      return { url: `${AUTHORIZE}?${q}` };
    },

    /**
     * TikTok sends the browser back here with a code. Returns the address to send the browser on to (always the front end named in
     * the settings, with only a plain "connected" or "error"). Anything wrong -> "error"; the reason goes to the server log only.
     */
    async callback({ code, state, error } = {}) {
      const back = (ok) => `${T.returnUrl}${T.returnUrl.includes("?") ? "&" : "?"}tiktok=${ok ? "connected" : "error"}`;
      try {
        if (!configured || error || !code) throw new Error(error ? `tiktok said: ${D.cleanText(error, 40)}` : "no code");
        const s = verifyToken(state, secret);
        if (!s || s.purpose !== "tiktok") throw new Error("bad or expired state");
        const user = await users.byId(s.uid);
        if (!user || user.status !== "active" || !isTeam(user, config)) throw new Error("not a team member");
        const r = await call("/v2/oauth/token/", { form: { client_key: T.clientKey, client_secret: T.clientSecret, code: String(code), grant_type: "authorization_code", redirect_uri: T.redirectUri } });
        if (!r.access_token || !r.refresh_token || !r.open_id) throw new Error("no token in the answer");
        if (!String(r.scope || "").split(",").includes("video.upload")) throw new Error("video.upload was not allowed");
        let name = null;
        try {
          const res = await fetchImpl(`${T.apiBase}/v2/user/info/?fields=open_id,display_name`, { headers: { authorization: `Bearer ${r.access_token}` }, signal: AbortSignal.timeout(15_000) });
          name = D.cleanText((await res.json().catch(() => ({})))?.data?.user?.display_name, 60) || null;
        } catch { /* the name is only for display */ }
        await store(String(r.open_id), r, name, user.id);
        await audit.log(user, { action: "update", entity: "tiktok", id: null, summary: `connected the TikTok account${name ? ` "${name}"` : ""}` });
        return back(true);
      } catch (e) {
        console.warn(`[tiktok] connect failed: ${e.message}`);
        return back(false);
      }
    },

    async disconnect(actor) {
      team(actor);
      const a = await account();
      if (!a) return { connected: false };
      const t = D.unseal(a.access_sealed, T.tokenKey);
      if (configured && t) { try { await call("/v2/oauth/revoke/", { form: { client_key: T.clientKey, client_secret: T.clientSecret, token: t } }); } catch { /* removed here either way */ } }
      await db.query("DELETE FROM tiktok_account WHERE open_id = $1", [a.open_id]);
      await audit.log(actor, { action: "update", entity: "tiktok", id: null, summary: "disconnected the TikTok account" });
      return { connected: false };
    },

    /** Send one finished video to the TikTok inbox as a draft. */
    async sendDraft(actor, { name, post, bytes }) {
      team(actor); ready();
      const a = await account();
      if (!a) throw new HttpError(409, "connect a TikTok account first");
      const kind = D.sniffVideo(bytes);
      if (!kind) throw new ValidationError("send a video file (MP4, MOV or WebM)");
      let postId = null;
      if (post) {
        const p = await one(db, "SELECT id, status FROM social_posts WHERE id = $1", [String(post)]);
        if (!p) throw notFound("post not found");
        if (p.status !== "approved" && p.status !== "posted") throw new ValidationError("approve the post before sending its video to TikTok");
        postId = p.id;
      }
      const sent = Number((await one(db, "SELECT COUNT(*) AS n FROM tiktok_uploads WHERE created > $1", [iso(clock() - 86400_000)]))?.n ?? 0);
      if (sent >= T.dailyLimit) throw new HttpError(429, `${sent} videos were already sent to TikTok in the last day; try again tomorrow`);

      const token = await accessToken(a), plan = D.planChunks(bytes.length), file = D.cleanName(name);
      const init = await call("/v2/post/publish/inbox/video/init/", { token, json: { source_info: { source: "FILE_UPLOAD", video_size: bytes.length, chunk_size: plan.chunk, total_chunk_count: plan.total } } });
      const publishId = String(init?.data?.publish_id || ""), url = D.safeUploadUrl(init?.data?.upload_url, T.apiBase);
      if (!publishId || !url) throw new HttpError(502, "TikTok did not give a place to send the video; try again");

      const id = newId();
      await db.query("INSERT INTO tiktok_uploads (id, created, updated, user_id, post, filename, size, publish_id, status) VALUES ($1,$2,$2,$3,$4,$5,$6,$7,'uploading')", [id, iso(clock()), actor.id, postId, file, bytes.length, publishId]);
      try {
        for (let i = 0; i < plan.total; i++) {
          const { start, end } = plan.range(i);
          let res;
          try { res = await fetchImpl(url, { method: "PUT", signal: AbortSignal.timeout(120_000), headers: { "content-type": kind.mime, "content-range": `bytes ${start}-${end}/${bytes.length}` }, body: bytes.subarray(start, end + 1) }); }
          catch { throw new Error("the upload to TikTok was interrupted"); }
          if (![200, 201, 206].includes(res.status)) throw new Error(`TikTok refused part ${i + 1} of the video (${res.status})`);
        }
      } catch (e) {
        await db.query("UPDATE tiktok_uploads SET status = 'failed', fail_reason = $2, updated = $3 WHERE id = $1", [id, D.cleanText(e.message, 100), iso(clock())]);
        await audit.log(actor, { action: "create", entity: "tiktok", id, summary: `sending "${file}" to TikTok failed` });
        throw new HttpError(502, `${D.cleanText(e.message, 100)}; try again`);
      }
      await db.query("UPDATE tiktok_uploads SET status = 'processing', updated = $2 WHERE id = $1", [id, iso(clock())]);
      await audit.log(actor, { action: "create", entity: "tiktok", id, summary: `sent "${file}" (${Math.round(bytes.length / 1048576 * 10) / 10} MB) to the TikTok inbox as a draft` });
      return pub(await one(db, "SELECT * FROM tiktok_uploads WHERE id = $1", [id]));
    },

    /** Ask TikTok how a sent video is getting on, and remember the answer. */
    async check(actor, id) {
      team(actor);
      let u = await one(db, "SELECT * FROM tiktok_uploads WHERE id = $1", [id]);
      if (!u) throw notFound("not found");
      if (configured && (u.status === "processing" || u.status === "uploading")) {
        const a = await account();
        if (a) {
          const r = await call("/v2/post/publish/status/fetch/", { token: await accessToken(a), json: { publish_id: u.publish_id } });
          const status = D.UPLOAD_STATUS[String(r?.data?.status || "")];
          if (status && status !== u.status) {
            await db.query("UPDATE tiktok_uploads SET status = $2, fail_reason = $3, updated = $4 WHERE id = $1", [id, status, status === "failed" ? D.cleanText(r?.data?.fail_reason, 100) || "TikTok could not process the video" : null, iso(clock())]);
            u = await one(db, "SELECT * FROM tiktok_uploads WHERE id = $1", [id]);
          }
        }
      }
      return pub(u);
    },
  };
}
