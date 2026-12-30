import { created, redirect } from "../http/reply.js";

/** Buildsuite360's adverts and daily social media posts (the Buildsuite360 team only: see auth/team.js). */
export default function socialRoutes(r, { social, tiktok }) {
  const m = {};          // signed in; the service checks the person is on the Buildsuite360 team (by email)
  r.get("/api/social/posts", m, (c) => social.list(c.user));
  r.post("/api/social/posts/generate", m, async (c) => created(await social.generate(c.user, await c.json())));
  r.get("/api/social/posts/:id", m, (c) => social.get(c.user, c.params.id));
  r.patch("/api/social/posts/:id", m, async (c) => social.update(c.user, c.params.id, await c.json()));
  r.post("/api/social/posts/:id/approve", m, (c) => social.approve(c.user, c.params.id));
  r.post("/api/social/posts/:id/posted", m, async (c) => social.markPosted(c.user, c.params.id, await c.json()));
  r.post("/api/social/posts/:id/skip", m, (c) => social.skip(c.user, c.params.id));
  r.get("/api/social/voice", m, (c) => social.voiceInfo(c.user));
  r.post("/api/social/voice", m, async (c) => social.voice(c.user, await c.json()));
  // a photo / screenshot / PDF of a notice, sent as the request body -> advert fields (nothing saved)
  r.post("/api/social/read-notice", m, async (c) => social.readNotice(c.user, await c.raw(social.noticeMaxBytes)));
  // pasted text (a forwarded tender email, or text copied from a website) -> the same advert fields (nothing saved)
  // TikTok: connect the team's account once, then send finished videos to its inbox as drafts. Tokens never leave the server.
  r.get("/api/social/tiktok", m, (c) => tiktok.status(c.user));
  r.post("/api/social/tiktok/connect", m, (c) => tiktok.connectUrl(c.user));
  r.get("/api/social/tiktok/callback", { public: true }, async (c) => redirect(await tiktok.callback(c.query, c.ip)));   // TikTok sends the browser here; the signed "state" says who started it
  r.post("/api/social/tiktok/disconnect", m, (c) => tiktok.disconnect(c.user));
  r.post("/api/social/tiktok/drafts", m, async (c) => created(await tiktok.sendDraft(c.user, { name: c.query.name, post: c.query.post, bytes: await c.raw(tiktok.maxBytes) })));
  r.get("/api/social/tiktok/drafts/:id", m, (c) => tiktok.check(c.user, c.params.id));
  r.post("/api/social/read-notice-text", m, async (c) => social.readNoticeText(c.user, (await c.json())?.text));
}
