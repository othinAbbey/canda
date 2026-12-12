import { RESOURCES } from "../domain/resources.js";
import { created } from "../http/reply.js";

/** The same five routes for every resource in domain/resources.js. */
import { ValidationError } from "../errors.js";

/** ?limit= and ?offset= for lists: whole numbers only, limit at most 1000. Nothing given means everything (up to the repository's ceiling). */
function paging(q) {
  const out = {};
  for (const [k, max] of [["limit", 1000], ["offset", 1_000_000]]) {
    if (q[k] === undefined) continue;
    if (!/^\d{1,9}$/.test(String(q[k]))) throw new ValidationError(`${k} must be a whole number`);
    out[k] = Math.min(Number(q[k]), max);
  }
  if (out.limit === 0) throw new ValidationError("limit must be at least 1");
  return out;
}

export default function resourceRoutes(r, { resources, summary }) {
  for (const [table, def] of Object.entries(RESOURCES)) {
    const read = { perm: def.read }, write = { perm: def.write };
    r.get(`/api/${table}`, read, (c) => resources.list(table, { project: c.query.project, organizationId: c.user.organization_id, ...paging(c.query) }));
    r.get(`/api/${table}/:id`, read, (c) => resources.get(table, c.params.id, c.user.organization_id));
    r.post(`/api/${table}`, write, async (c) => created(await resources.create(c.user, table, await c.json())));
    r.patch(`/api/${table}/:id`, write, async (c) => resources.update(c.user, table, c.params.id, await c.json()));
    r.delete(`/api/${table}/:id`, write, async (c) => { await resources.remove(c.user, table, c.params.id); return { deleted: true }; });
  }
  r.get("/api/data", { perm: "projects:read" }, (c) => summary.data(c.user));
  r.get("/api/export", { perm: "projects:write" }, async (c) => ({ exported: new Date().toISOString(), ...(await summary.data(c.user)), ...Object.fromEntries(await Promise.all(["locations", "materials", "suppliers", "rates"].map(async (t) => [t, await resources.list(t)]))) }));
}
