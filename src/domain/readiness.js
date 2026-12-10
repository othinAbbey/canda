/**
 * Company readiness for a tender: the tender's requirements against the company's document library.
 * Pure: no AI, no database, no clock of its own. The AI may suggest which document answers which requirement;
 * THIS code decides what that means: a document that has expired (or will have by the deadline) does not count, a requirement
 * the AI points at a document that does not exist counts as missing, and the score and verdict are worked out here.
 *
 * Two kinds of requirement:
 *   company   something the company already has and can reuse from tender to tender (registration, licence, tax clearance, accounts, CVs...)
 *   specific  something made for THIS tender (bid security, the form of bid, prices, method statement, power of attorney...): not in the library,
 *             listed as "to prepare" and left out of the score.
 */
export const KINDS = [
  { id: "incorporation", label: "Certificate of incorporation / registration", re: /\b(incorporat\w*|certificate of registration|registration certificate|business registration|articles of association|memorandum|ursb|company registration)\b/i },
  { id: "trading_licence", label: "Trading / business licence", re: /\b(trading licen[cs]e|business licen[cs]e|operating licen[cs]e|trade licen[cs]e|licen[cs]e to (operate|trade))\b/i },
  { id: "tax_clearance", label: "Tax clearance / TIN", re: /\b(tax clearance|tax compliance|tax identification|\btin\b|ura clearance|income tax)\b/i },
  { id: "vat", label: "VAT certificate", re: /\bvat\b/i },
  { id: "social_security", label: "NSSF / social security", re: /\b(nssf|social security)\b/i },
  { id: "contractor_registration", label: "Contractor / procurement registration (PPDA, ERB, UCC...)", re: /\b(ppda|pdpa|prequalif\w*|pre-qualif\w*|contractor'?s? registration|registered contractor|erb\b|ucc\b|engineers registration board|registration with the (authority|board)|class [a-d]\b)\b/i },
  { id: "audited_accounts", label: "Audited accounts / financial statements", re: /\b(audited|financial statements?|annual accounts|balance sheet|turnover)\b/i },
  { id: "bank_statement", label: "Bank statement / bank reference", re: /\b(bank statements?|bank reference|bank letter|credit facility|line of credit|letter of credit|financial capacity|liquidity)\b/i },
  { id: "company_profile", label: "Company profile", re: /\b(company profile|business profile|organi[sz]ation(al)? (chart|structure)|profile of the (company|firm))\b/i },
  { id: "cvs", label: "CVs / key staff", re: /\b(cvs?\b|curriculum vitae|key (staff|personnel)|qualifications? of|project manager|site engineer|personnel)\b/i },
  { id: "equipment", label: "Equipment list", re: /\b(equipment|plant and|machinery|plant list)\b/i },
  { id: "experience", label: "Past projects / completion certificates / references", re: /\b(similar (works|contracts|projects|assignments)|completion certificates?|past (projects|contracts|experience)|previous (projects|contracts|experience)|experience|reference letters?|references|track record)\b/i },
  { id: "insurance", label: "Insurance", re: /\b(insurance|indemnity|workmen'?s? compensation|wiba)\b/i },
  { id: "health_safety", label: "Health, safety and environment policy", re: /\b(health and safety|hse\b|safety polic\w*|environmental polic\w*|esia|environmental and social)\b/i },
  { id: "other", label: "Other", re: null },
];
export const KIND_IDS = KINDS.map((k) => k.id);
export const kindLabel = (id) => KINDS.find((k) => k.id === id)?.label || "Other";

/** Things that are made, bought or signed for one tender: they cannot come from the library. */
const SPECIFIC = /\b(bid security|bid bond|tender security|bank guarantee|performance (bond|security)|form of (bid|tender)|bid form|tender form|price schedule|priced|bill of quantities|\bboq\b|method statement|work plan|work programme|programme of works|construction programme|site visit|pre-?bid (meeting|conference)|power of attorney|bid validity|validity of (the )?(bid|tender)|bid declaration|declaration|sealed|envelope|originals? and|copies of the (bid|tender)|bid fee|document fee|non-?refundable|signed by|initialled|addendum|clarification|alternative bid)\b/i;

const DAY = 86400000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const clip = (v, n) => (v === null || v === undefined ? null : String(v).replace(/\s+/g, " ").trim().slice(0, n) || null);
const dateOrNull = (v) => (DATE.test(String(v || "")) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`)) ? String(v) : null);
const days = (from, to) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY);

/** What the AI said about ONE uploaded document -> the fields the library keeps. Anything unrecognised is dropped. */
export function cleanProfile(raw = {}) {
  return {
    kind: KIND_IDS.includes(raw.kind) ? raw.kind : "other",
    title: clip(raw.title, 150),
    issuer: clip(raw.issuer, 150),
    expires: dateOrNull(raw.expires),
    summary: clip(raw.summary, 400),
  };
}

/** The kind of document a requirement asks for, by its wording; null when the wording does not point at one. */
export function kindOfRequirement(text) {
  const t = String(text || "");
  return KINDS.find((k) => k.re && k.re.test(t))?.id || null;
}
/** Every kind of document the wording points at (a requirement may ask for two). */
export const kindsOfRequirement = (text) => KINDS.filter((k) => k.re && k.re.test(String(text || ""))).map((k) => k.id);
export const isSpecific = (text) => SPECIFIC.test(String(text || ""));

/** Whether a library document can be relied on: "ok", "expired" (already), or "expires_before" the tender closes. */
export function validity(doc, { today, deadline }) {
  if (!doc.expires) return "ok";
  const exp = String(doc.expires).slice(0, 10);
  if (exp < today) return "expired";
  if (deadline && exp < String(deadline).slice(0, 10)) return "expires_before";
  return "ok";
}

/** Rules only, no AI: match each requirement to documents of the kind its wording asks for. */
export function ruleMatch(requirements, docs) {
  const out = {};
  for (const r of requirements) {
    if (isSpecific(r.text)) { out[r.id] = { kind: "specific", docs: [], reason: null }; continue; }
    const k = kindOfRequirement(r.text);
    if (!k) { out[r.id] = { kind: "unknown", docs: [], reason: null }; continue; }
    out[r.id] = { kind: "company", docs: docs.filter((d) => d.kind === k).map((d) => d.id), reason: null, wants: k };
  }
  return out;
}

/**
 * What the AI said -> the same shape as ruleMatch. `refs` maps R1.. to requirements, `docRefs` maps D1.. to library documents.
 * Unknown references are ignored; a "company" answer that names no real document stays "company" with no documents (so it counts as missing).
 */
export function cleanMatches(raw = {}, refs, docRefs) {
  const byDoc = new Map(Object.entries(docRefs).map(([k, v]) => [k.toUpperCase(), v]));
  const byReq = new Map(Object.entries(refs).map(([k, v]) => [k.toUpperCase(), v]));
  const out = {};
  for (const x of Array.isArray(raw.requirements) ? raw.requirements : []) {
    const req = byReq.get(String(x?.ref || "").trim().toUpperCase());
    if (!req || out[req.id]) continue;
    const kind = ["company", "specific", "unknown"].includes(x.type) ? x.type : "unknown";
    let named = [...new Set((Array.isArray(x.documents) ? x.documents : []).map((d) => byDoc.get(String(d || "").trim().toUpperCase())).filter(Boolean))];
    // When the wording clearly asks for certain kinds of document, a document of another kind cannot answer it, whatever the AI says.
    const wanted = kindsOfRequirement(req.text);
    if (wanted.length) named = named.filter((d) => wanted.includes(d.kind));
    const found = named.map((d) => d.id);
    out[req.id] = { kind, docs: kind === "company" ? found : [], reason: clip(x.reason, 240) };
  }
  return out;
}

/**
 * The finished report. `matches` is ruleMatch or cleanMatches output (anything not in it is treated as unknown).
 * Statuses per requirement:  ready | expired | missing | specific | unknown | na
 * Score = ready / (ready + expired + missing): only what the company could have in its library. Verdict: ready (no gaps), not_ready (a mandatory gap), nearly.
 */
export function assess({ requirements, docs, matches, today, deadline }) {
  const byId = new Map(docs.map((d) => [d.id, d]));
  const items = requirements.map((r) => {
    const base = { id: r.id, text: r.text, mandatory: r.mandatory === true || r.mandatory === 1, checklist: r.status };
    if (r.status === "na") return { ...base, status: "na", documents: [], reason: null };
    const m = matches[r.id] || { kind: "unknown", docs: [], reason: null };
    if (m.kind === "specific") return { ...base, status: "specific", documents: [], reason: m.reason };
    if (m.kind === "unknown") return { ...base, status: "unknown", documents: [], reason: m.reason };
    const have = m.docs.map((id) => byId.get(id)).filter(Boolean).map((d) => ({ id: d.id, name: d.title || d.name, kind: d.kind, expires: d.expires ? String(d.expires).slice(0, 10) : null, validity: validity(d, { today, deadline }) }));
    const good = have.filter((d) => d.validity === "ok");
    if (good.length) return { ...base, status: "ready", documents: have, reason: null };
    if (have.length) {
      const d = have[0];
      return { ...base, status: "expired", documents: have, reason: d.validity === "expired" ? `${d.name} expired on ${d.expires}: upload the renewed one.` : `${d.name} expires on ${d.expires}, before this tender closes (${String(deadline).slice(0, 10)}): renew it first.` };
    }
    return { ...base, status: "missing", documents: [], reason: m.wants ? `Upload your ${kindLabel(m.wants).toLowerCase()} to the company documents.` : (m.reason || "No document in the company documents answers this.") };
  });
  const counted = items.filter((i) => ["ready", "expired", "missing"].includes(i.status));
  const ready = counted.filter((i) => i.status === "ready").length;
  const score = counted.length ? Math.round((ready / counted.length) * 100) : 0;
  const gaps = counted.filter((i) => i.status !== "ready");
  const verdict = !counted.length ? "nearly" : !gaps.length ? "ready" : gaps.some((i) => i.mandatory) ? "not_ready" : "nearly";
  return { items, score, verdict, counts: { ready, expired: items.filter((i) => i.status === "expired").length, missing: items.filter((i) => i.status === "missing").length,
    specific: items.filter((i) => i.status === "specific").length, unknown: items.filter((i) => i.status === "unknown").length } };
}

/** A fingerprint, so the page can tell the library (or the checklist) changed since a check. */
export const libraryPrint = (docs) => docs.map((d) => `${d.id}:${d.sha256}:${d.kind}:${d.expires ? String(d.expires).slice(0, 10) : ""}`).sort().join("|");
export const requirementsPrint = (reqs) => reqs.map((r) => `${r.id}:${r.status}:${String(r.text).slice(0, 80)}`).sort().join("|");

/** Library documents the company should look at: expired, or expiring within `soon` days. */
export function expiring(docs, today, soon = 60) {
  return docs.filter((d) => d.expires).map((d) => ({ ...d, left: days(today, String(d.expires).slice(0, 10)) })).filter((d) => d.left <= soon).sort((a, b) => a.left - b.left);
}
