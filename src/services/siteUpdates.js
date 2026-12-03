import { HttpError, ValidationError } from "../errors.js";
import { now } from "../ids.js";
import { one } from "../db/index.js";

const ID = /^[A-Za-z0-9_-]{8,64}$/;
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o?.[k] !== undefined && o[k] !== null && o[k] !== "").map((k) => [k, o[k]]));

/**
 * Updates written on a phone, possibly with no signal, and sent later (see the Site Updates page). Each one carries an id made
 * on the phone; the first time it arrives it is saved, any later time (the reply was lost, the phone retried) the first result is
 * returned and nothing is saved again. The records themselves are made by the same services the rest of the app uses, so the
 * same checks, rights and audit trail apply.
 */
export function createSiteUpdates({ db, resources, files }) {
  /** Claims the id before saving; whoever claims it saves it, anyone else gets the earlier result. */
  async function claim(actor, clientId, kind) {
    if (!ID.test(String(clientId || ""))) throw new ValidationError("the update has no valid id");
    try { await db.query("INSERT INTO site_updates (organization_id, client_id, kind, record_id, user_id, created) VALUES ($1,$2,$3,'',$4,$5)", [actor.organization_id, clientId, kind, actor.id, now()]); return null; }
    catch (e) {
      if (e.kind !== "unique") throw e;
      const row = await one(db, "SELECT * FROM site_updates WHERE organization_id = $1 AND client_id = $2", [actor.organization_id, clientId]);
      if (!row.record_id) throw new HttpError(409, "that update is still being saved; try again in a moment");
      return { id: row.record_id, kind: row.kind, duplicate: true };
    }
  }
  const finish = (actor, clientId, recordId) => db.query("UPDATE site_updates SET record_id = $1 WHERE organization_id = $2 AND client_id = $3", [recordId, actor.organization_id, clientId]);
  const release = (actor, clientId) => db.query("DELETE FROM site_updates WHERE organization_id = $1 AND client_id = $2 AND record_id = ''", [actor.organization_id, clientId]);
  async function once(actor, clientId, kind, make) {
    const earlier = await claim(actor, clientId, kind);
    if (earlier) return earlier;
    try { const row = await make(); await finish(actor, clientId, row.id); return { id: row.id, kind, duplicate: false }; }
    catch (e) { await release(actor, clientId); throw e; }       // a refused update can be fixed and sent again
  }

  return {
    maxBytes: files.maxBytes,
    /** A daily log or an issue. `data` holds the form's fields. */
    submit(actor, { client_id, kind, data } = {}) {
      if (kind === "log") return once(actor, client_id, "log", () => resources.create(actor, "logs", pick(data, ["project", "date", "weather", "workers", "work", "visitors", "delays", "safety"])));
      if (kind === "issue") return once(actor, client_id, "issue", () => resources.create(actor, "issues", { type: "Site report", status: "open", ...pick(data, ["project", "title", "severity", "detail"]) }));
      if (kind === "cost") {
        const n = Number(data?.amount);
        if (!Number.isFinite(n) || n <= 0) throw new ValidationError("the amount must be more than zero");   // a typo on a phone should not record a free or negative cost
        return once(actor, client_id, "cost", () => resources.create(actor, "costs", pick(data, ["project", "category", "item", "amount", "date", "supplier"])));
      }
      throw new ValidationError("kind must be log, issue or cost");
    },
    /** A photo saved with the project's documents: a progress photo (the default) or a receipt (category Invoices), the caption as its note. */
    photo(actor, { client_id, project, name, note, category, bytes }) {
      return once(actor, client_id, "photo", () => files.upload(actor, { project, name, category: category === "Invoices" ? "Invoices" : "Photos", note, bytes }));
    },
  };
}
