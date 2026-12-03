import { created } from "../http/reply.js";

/** What the offline site app sends (see services/siteUpdates.js). Rights: logs and issues need projects:write, photos files:write. */
export default function siteRoutes(r, { siteUpdates, receipts }) {
  r.post("/api/site/updates", { perm: "projects:write" }, async (c) => { const out = await siteUpdates.submit(c.user, await c.json()); return out.duplicate ? out : created(out); });
  // a photo or PDF of a receipt, sent as the request body -> a DRAFT cost to check (nothing is saved; see services/receipts.js)
  r.post("/api/site/receipts", { perm: "projects:write" }, async (c) => receipts.read(c.user, await c.raw(receipts.maxBytes), { project: c.query.project }));
  // the photo is the request body; its details are in the query string
  r.post("/api/site/photos", { perm: "files:write" }, async (c) => { const out = await siteUpdates.photo(c.user, { ...c.query, bytes: await c.raw(siteUpdates.maxBytes) }); return out.duplicate ? out : created(out); });
}
