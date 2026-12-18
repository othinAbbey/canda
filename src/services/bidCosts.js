import { can } from "../auth/permissions.js";
import { CURRENCIES, KINDS, suggestItems, totals } from "../domain/bidCost.js";
import { HttpError, ValidationError, notFound } from "../errors.js";
import { newId, now } from "../ids.js";
import { one } from "../db/index.js";

const MAX_LINES = 60;

/**
 * What it costs to submit a bid. Lines come from the notice (document fee, bid security, site visit) or are added by hand; the totals are
 * worked out here, per currency, never mixed. Anyone in the company who can see the tender sees the costs; staff who work on it change them.
 */
export function createBidCosts({ db, bids, audit }) {
  const lines = (tender) => db.query("SELECT * FROM bid_costs WHERE tender = $1 ORDER BY created, id", [tender]);
  const shape = (rows) => rows.map((r) => ({ ...r, amount: r.amount == null ? null : Number(r.amount), refundable: !!r.refundable }));

  async function context(actor, tenderId, { write = false } = {}) {
    const tender = await bids.tenderFor(actor, tenderId);                 // 404 for another company's tender
    const edit = can(actor, "tenders:write") || (await bids.isAssignee(tenderId, actor.id));
    if (write && !edit) throw new HttpError(403, "only staff who work on tenders, or someone given a task on this tender, can change its costs");
    return { tender, edit };
  }
  async function view(actor, tenderId) {
    const { tender, edit } = await context(actor, tenderId);
    const items = shape(await lines(tender.id));
    return { items, ...totals(items), kinds: KINDS, currencies: CURRENCIES, can_edit: edit, default_currency: tender.currency || "UGX" };
  }
  function clean(b, { partial = false } = {}) {
    if (!b || typeof b !== "object" || Array.isArray(b)) throw new ValidationError("send the cost as an object");
    const v = {};
    if (!partial || "kind" in b) { if (!KINDS[b.kind]) throw new ValidationError(`kind must be one of: ${Object.keys(KINDS).join(", ")}`); v.kind = b.kind; }
    if (!partial || "label" in b) { const l = String(b.label ?? "").replace(/[\x00-\x1f]/g, " ").trim(); if (!l || l.length > 200) throw new ValidationError("give the cost a label (up to 200 characters)"); v.label = l; }
    if ("amount" in b) {
      if (b.amount === null || b.amount === "") v.amount = null;
      else { const n = Number(b.amount); if (!Number.isFinite(n) || n < 0 || n >= 1e13) throw new ValidationError("the amount must be a number from 0 to 9,999,999,999,999"); v.amount = n; }
    } else if (!partial) v.amount = null;
    if ("currency" in b || !partial) { const c = String(b.currency ?? "UGX").toUpperCase(); if (!CURRENCIES.includes(c)) throw new ValidationError(`currency must be one of: ${CURRENCIES.join(", ")}`); v.currency = c; }
    if ("refundable" in b) v.refundable = b.refundable === true;
    if ("note" in b) { const n = String(b.note ?? "").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "").trim(); if (n.length > 1000) throw new ValidationError("keep the note under 1000 characters"); v.note = n || null; }
    if ("status" in b) { if (!["estimated", "paid"].includes(b.status)) throw new ValidationError("status must be estimated or paid"); v.status = b.status; v.paid_at = b.status === "paid" ? now() : null; }
    return v;
  }
  const insert = async (actor, tender, v, source) => {
    const row = { id: newId(), created: now(), organization_id: actor.organization_id, tender, created_by: actor.id, refundable: false, status: "estimated", source, note: null, ...v };
    const c = Object.keys(row);
    await db.query(`INSERT INTO bid_costs (${c.join(",")}) VALUES (${c.map((_, i) => `$${i + 1}`).join(",")})`, Object.values(row));
    return row;
  };

  return {
    view,

    /** Add the lines the notice implies (document fee, bid security, site visit) that are not already there. Nothing is invented: a line with no known price has no amount. */
    async suggest(actor, tenderId) {
      const { tender } = await context(actor, tenderId, { write: true });
      const found = tender.ai_summary ? JSON.parse(tender.ai_summary) : {};
      const have = new Set((await lines(tender.id)).filter((l) => l.source === "notice").map((l) => l.kind));
      const fresh = suggestItems(tender, found).filter((i) => !have.has(i.kind));
      if ((await lines(tender.id)).length + fresh.length > MAX_LINES) throw new ValidationError("too many cost lines on one tender");
      for (const i of fresh) await insert(actor, tender.id, i, "notice");
      if (fresh.length) await audit.log(actor, { action: "update", entity: "tenders", id: tender.id, summary: `${tender.title}: ${fresh.length} bid cost line${fresh.length === 1 ? "" : "s"} added from the notice` });
      return { ...(await view(actor, tenderId)), added: fresh.length, read: !!tender.ai_status };
    },

    async add(actor, tenderId, b) {
      const { tender } = await context(actor, tenderId, { write: true });
      if ((await lines(tender.id)).length >= MAX_LINES) throw new ValidationError("too many cost lines on one tender");
      const v = clean(b); await insert(actor, tender.id, { ...v, refundable: v.kind === "bid_security" ? v.refundable !== false : v.refundable === true }, "manual");
      await audit.log(actor, { action: "update", entity: "tenders", id: tender.id, summary: `${tender.title}: bid cost added: ${v.label}${v.amount != null ? ` (${v.currency} ${v.amount})` : ""}` });
      return view(actor, tenderId);
    },

    async update(actor, id, b) {
      const row = await one(db, "SELECT c.* FROM bid_costs c JOIN tenders t ON t.id = c.tender WHERE c.id = $1 AND t.organization_id = $2", [id, actor.organization_id]);
      if (!row) throw notFound("cost not found");
      const { tender } = await context(actor, row.tender, { write: true });
      const v = clean(b, { partial: true }); if (!Object.keys(v).length) throw new ValidationError("nothing to change");
      const w = { ...v, updated: now() }, c = Object.keys(w);
      await db.query(`UPDATE bid_costs SET ${c.map((k, i) => `${k} = $${i + 1}`).join(", ")} WHERE id = $${c.length + 1}`, [...Object.values(w), id]);
      await audit.log(actor, { action: "update", entity: "tenders", id: tender.id, summary: `${tender.title}: bid cost changed: ${row.label}` });
      return view(actor, row.tender);
    },

    async remove(actor, id) {
      const row = await one(db, "SELECT c.* FROM bid_costs c JOIN tenders t ON t.id = c.tender WHERE c.id = $1 AND t.organization_id = $2", [id, actor.organization_id]);
      if (!row) throw notFound("cost not found");
      const { tender } = await context(actor, row.tender, { write: true });
      await db.query("DELETE FROM bid_costs WHERE id = $1", [id]);
      await audit.log(actor, { action: "delete", entity: "tenders", id: tender.id, summary: `${tender.title}: bid cost removed: ${row.label}` });
      return view(actor, row.tender);
    },
  };
}
