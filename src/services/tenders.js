import { HttpError, ValidationError, notFound } from "../errors.js";
import { isTeam } from "../auth/team.js";
import { isRealDate } from "../domain/resources.js";
import { NOTICE_MAX, sniffNotice } from "../domain/noticeFile.js";
import { newId, now } from "../ids.js";
import { createListingsProvider, LISTINGS_ID } from "../tenders/listings.js";
import { createWorldBankProvider } from "../tenders/worldbank.js";
import { createAfdbProvider } from "../tenders/afdb.js";
import { createUndpProvider } from "../tenders/undp.js";
import { createEgpProvider } from "../tenders/egp.js";

/** The sources this server searches: World Bank always; AfDB, UNDP and Uganda's eGP portal unless switched off. */
export function defaultTenderProviders(config = {}) {
  const f = config.tenderFeeds || {};
  return [
    createWorldBankProvider(),
    ...(f.afdb === false ? [] : [createAfdbProvider(f.afdbUrl ? { url: f.afdbUrl } : {})]),
    ...(f.undp === false ? [] : [createUndpProvider(f.undpBase ? { base: f.undpBase } : {})]),
    ...(f.egp === false ? [] : [createEgpProvider(f.egpBase ? { base: f.egpBase } : {})]),
  ];
}

const TTL = 10 * 60_000;      // be polite to public APIs: identical searches are answered from memory for 10 minutes

/**
 * Tender search across providers. A provider is { id, name, note, search({q, country, rows, offset}) -> {total, items[]} }.
 * To add a source, write a provider with that shape and add it to the list below.
 */
export function createTenders({ db, providers: external = defaultTenderProviders(), audit, config = {} }) {
  // The team's own listings are always searched, whichever outside sources are switched on.
  const providers = [...external, createListingsProvider({ db })];
  const byId = Object.fromEntries(providers.map((p) => [p.id, p]));
  const cache = new Map();

  /** Which of these notices are already in the pipeline? */
  /** Which of these notices are already in this company's pipeline? Keyed "source|external_id". */
  async function inPipeline(organizationId, items) {
    const ids = [...new Set(items.map((t) => t.external_id).filter(Boolean))];
    if (!ids.length) return new Map();
    const rows = await db.query(`SELECT id, source, external_id, status FROM tenders WHERE organization_id = $1 AND external_id IN (${ids.map((_, i) => `$${i + 2}`).join(",")})`, [organizationId, ...ids]);
    return new Map(rows.map((r) => [`${r.source}|${r.external_id}`, r]));
  }
  const ALL = "all";

  /** One provider's page, answered from memory for 10 minutes. */
  async function fetchPage(provider, q, country, rows, offset) {
    const key = JSON.stringify([provider.id, q, country, rows, offset]), hit = cache.get(key);
    if (!provider.live && hit && hit.at > Date.now() - TTL) return hit.result;
    const result = await provider.search({ q, country, rows, offset });
    if (!provider.live) cache.set(key, { at: Date.now(), result });
    return result;
  }

  const team = (actor) => { if (!isTeam(actor, config)) throw new HttpError(403, "only the Buildsuite360 team can list tenders for everyone"); };
  const text = (v, max, name, required = false) => {
    const t = String(v ?? "").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "").trim();
    if (required && !t) throw new ValidationError(`${name} is required`);
    if (t.length > max) throw new ValidationError(`${name} must be at most ${max} characters`);
    return t || null;
  };

  return {
    /** List a tender for every company (team only). It shows in the tender search at once. */
    async list(actor, b = {}) {
      team(actor);
      if (!b || typeof b !== "object" || Array.isArray(b)) throw new ValidationError("send the tender as an object");
      const v = { title: text(b.title, 300, "title", true), buyer: text(b.buyer, 200, "buyer"), country: text(b.country, 60, "country") || "Uganda", type: text(b.type, 60, "type"),
        method: text(b.method, 80, "method"), reference: text(b.reference, 120, "reference"), description: text(b.description, 2000, "description"),
        published: text(b.published, 10, "published date"), deadline: text(b.deadline, 10, "deadline"), url: text(b.url, 500, "link") };
      for (const k of ["published", "deadline"]) if (v[k] && !isRealDate(v[k])) throw new ValidationError(`${k === "deadline" ? "deadline" : "published date"} must be a real date (YYYY-MM-DD)`);
      if (v.url && !/^https:\/\/[^\s<>"']+$/.test(v.url)) throw new ValidationError("the link must start with https://");
      const row = { id: newId(), created: now(), created_by: actor.id, ...v };
      const c = Object.keys(row);
      await db.query(`INSERT INTO listed_tenders (${c.join(",")}) VALUES (${c.map((_, i) => `$${i + 1}`).join(",")})`, Object.values(row));
      await audit?.log(actor, { action: "create", entity: "listed_tenders", id: row.id, summary: `listed a tender for everyone: ${v.title.slice(0, 150)}` });
      return { ...row, source: LISTINGS_ID, external_id: row.id };
    },
    noticeMax: NOTICE_MAX,
    /** Keep the photo or PDF a listing came from, so the whole notice can be read later (team only). */
    async attachNotice(actor, id, { name, bytes }) {
      team(actor);
      const kind = sniffNotice(bytes); if (!kind) throw new ValidationError("attach the notice as a photo (JPG, PNG, WebP) or a PDF");
      const clean = String(name || `notice.${kind.ext}`).replace(/\\/g, "/").split("/").pop().replace(/[\x00-\x1f"]/g, "").slice(0, 120) || `notice.${kind.ext}`;
      const r = await db.query("UPDATE listed_tenders SET notice_name = $1, notice_mime = $2, notice_size = $3, notice_data = $4, updated = $5 WHERE id = $6 RETURNING id", [clean, kind.mime, bytes.length, bytes, now(), id]);
      if (!r.length) throw notFound("listed tender not found");
      await audit?.log(actor, { action: "upload", entity: "listed_tenders", id, summary: `attached the notice (${clean}) to a listed tender` });
      return { ok: true, name: clean, size: bytes.length };
    },
    /** The tenders the team has listed (team only), newest first, including closed ones. */
    async listed(actor) { team(actor); return { items: await db.query("SELECT id, created, title, buyer, country, type, reference, deadline, url, notice_name FROM listed_tenders ORDER BY created DESC, id DESC LIMIT 500") }; },
    async unlist(actor, id) {
      team(actor);
      const r = await db.query("DELETE FROM listed_tenders WHERE id = $1 RETURNING id, title", [id]);
      if (!r.length) throw notFound("listed tender not found");
      await audit?.log(actor, { action: "delete", entity: "listed_tenders", id, summary: `removed a listed tender: ${String(r[0].title).slice(0, 150)}` });
      return { ok: true };
    },

    /** The newest notices from every source for one country, not tied to any company (the daily social posts use this). */
    async latest({ q = "", country = "" } = {}) {
      const results = await Promise.all(providers.map((p) => fetchPage(p, q, country, 200, 0).then((r) => ({ p, r }), (e) => ({ p, e }))));
      const items = results.filter((x) => x.r).flatMap((x) => x.r.items.map((t) => ({ ...t, source_name: x.p.name })));
      items.sort((a, b) => String(b.published || "").localeCompare(String(a.published || "")));
      return { items, failed: results.filter((x) => x.e).map((x) => ({ source: x.p.id, name: x.p.name, error: x.e.message })) };
    },

    sources: () => [
      ...(providers.length > 1 ? [{ id: ALL, name: "All sources", note: `Searches ${providers.map((p) => p.name).join(", ")} together, newest first.` }] : []),
      ...providers.map(({ id, name, note }) => ({ id, name, note })),
    ],

    /** Search one provider, or all of them merged (newest first). Marks the notices already in THIS company's pipeline. */
    async search(actor, { source = providers.length > 1 ? ALL : providers[0]?.id, q = "", country = "", page = 1 } = {}) {
      const rows = 50, pageNo = Math.max(1, Number(page) || 1);
      let total, items, failed = [];
      if (source === ALL) {
        // Each source gives its first 200; merged, sorted by date, then paged here. A source that fails is reported, not fatal.
        const results = await Promise.all(providers.map((p) => fetchPage(p, q, country, 200, 0).then((r) => ({ p, r }), (e) => ({ p, e }))));
        failed = results.filter((x) => x.e).map((x) => ({ source: x.p.id, name: x.p.name, error: x.e.message }));
        const merged = results.filter((x) => x.r).flatMap((x) => x.r.items);
        // Only when every OUTSIDE source failed and nothing at all was found is it an error (the team's own listings can't "fail").
        if (!merged.length && failed.length && failed.length === results.filter((x) => !x.p.live).length) throw new HttpError(502, failed.map((f) => f.error).join(" "));
        merged.sort((a, b) => String(b.published || "").localeCompare(String(a.published || "")));
        total = merged.length; items = merged.slice((pageNo - 1) * rows, pageNo * rows);
      } else {
        const provider = byId[source];
        if (!provider) throw new ValidationError(`unknown source (choose: ${[ALL, ...providers.map((p) => p.id)].join(", ")})`);
        let result;
        try { result = await fetchPage(provider, q, country, rows, (pageNo - 1) * rows); }
        catch (e) { throw new HttpError(502, e.message); }
        total = result.total; items = result.items;
      }
      const saved = await inPipeline(actor.organization_id, items);
      return {
        source, page: pageNo, total, has_more: pageNo * rows < total, failed,
        items: items.map((t) => { const s = saved.get(`${t.source}|${t.external_id}`); return { ...t, pipeline_id: s?.id ?? null, pipeline_status: s?.status ?? null }; }),
      };
    },
  };
}
