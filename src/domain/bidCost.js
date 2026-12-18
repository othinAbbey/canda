/** What it costs to bid. Pure rules: reading amounts out of a notice's words, suggesting lines, and totalling per currency. */
export const CURRENCIES = ["UGX", "USD", "EUR", "KES", "TZS"];
export const KINDS = {
  document_fee: "Bid documents", bid_security: "Bid security (deposit)", guarantee_fee: "Bank charge for a bid guarantee", site_visit: "Site visit", printing: "Printing and binding",
  courier: "Delivery of the bid", notary: "Notary, stamping or certification", travel: "Travel and accommodation", other: "Other",
};
const CODE = { ugx: "UGX", ush: "UGX", ushs: "UGX", shs: "UGX", usd: "USD", "us$": "USD", "$": "USD", eur: "EUR", "€": "EUR", kes: "KES", kshs: "KES", tzs: "TZS", tshs: "TZS" };

/** "UGX 100,000 non-refundable" -> { amount: 100000, currency: "UGX" }. Null when there is no clear amount. */
export function parseAmount(text) {
  const t = String(text || "");
  const m = /(UGX|USD|US\$|EUR|€|KES|TZS|UShs?\.?|Kshs\.?|Tshs\.?|Shs\.?|\$)\s*([0-9][0-9,]*(?:\.[0-9]+)?)(?:\s*\/=)?/i.exec(t) || /([0-9][0-9,]*(?:\.[0-9]+)?)\s*(?:\/=\s*)?(UGX|USD|EUR|KES|TZS)\b/i.exec(t);
  if (!m) return null;
  const first = /^[A-Za-z$€]/.test(m[1]);
  const code = CODE[String(first ? m[1] : m[2]).toLowerCase().replace(/\.$/, "")], raw = first ? m[2] : m[1];
  const amount = Number(raw.replace(/,/g, ""));
  return code && Number.isFinite(amount) && amount > 0 && amount < 1e13 ? { amount, currency: code } : null;
}
export const parsePercent = (text) => { const m = /(\d{1,3}(?:\.\d+)?)\s?(?:%|per\s?cent)/i.exec(String(text || "")); const n = m ? Number(m[1]) : null; return n > 0 && n <= 100 ? n : null; };
const round = (n) => Math.round(n * 100) / 100;

/**
 * The cost lines a notice implies: the document fee, the bid security and the site visit. Amounts come from the structured fields the AI
 * recorded when it has them, else from the notice's own words. A percentage security is worked out from the tender's estimated value when
 * there is one. Anything required but not priced is added with no amount so the person sees it and fills it in.
 */
export function suggestItems(tender, found = {}) {
  const items = [];
  const cur = (f) => (CURRENCIES.includes(f) ? f : null);
  const fee = found.document_fee;
  if (fee || found.document_fee_amount) {
    const p = parseAmount(fee), amount = found.document_fee_amount ?? p?.amount ?? null, currency = cur(found.money_currency) || p?.currency || tender.currency || "UGX";
    items.push({ kind: "document_fee", label: "Buy the bid documents", amount, currency, refundable: false, note: fee ? `The notice says: ${fee}` : null });
  }
  const sec = found.bid_security;
  if (sec || found.bid_security_amount || found.bid_security_percent) {
    const p = parseAmount(sec), pct = found.bid_security_percent ?? parsePercent(sec);
    let amount = found.bid_security_amount ?? p?.amount ?? null, currency = cur(found.money_currency) || p?.currency || tender.currency || "UGX", note = sec ? `The notice says: ${sec}` : null;
    if (amount == null && pct && Number(tender.value) > 0) { amount = round((Number(tender.value) * pct) / 100); currency = tender.currency || currency; note = `${pct}% of the estimated tender value; change it when your bid price is known. ${note || ""}`.trim(); }
    else if (amount == null && pct) note = `${pct}% of your bid price: enter the amount once your price is known. ${note || ""}`.trim();
    items.push({ kind: "bid_security", label: "Bid security", amount, currency, refundable: true, note });
    items.push({ kind: "guarantee_fee", label: "Bank charge if you use a bid guarantee instead of cash", amount: null, currency, refundable: false, note: "Ask your bank for its fee and enter it. Leave it out if you deposit cash." });
  }
  if (found.site_visit) {
    const bit = found.site_visit_mandatory === true || /mandatory|compulsory/i.test(found.site_visit) ? "Mandatory. " : "";
    items.push({ kind: "site_visit", label: "Site visit / pre-bid meeting", amount: null, currency: tender.currency || "UGX", refundable: false, note: `${bit}${found.site_visit}. Enter your travel, accommodation and time cost.` });
  }
  return items;
}

/** Totals per currency (never mixed): everything, what is needed up front, what will not come back, what is paid, and the lines still without a price. */
export function totals(items) {
  const by = {}, unpriced = [];
  for (const i of items) {
    if (i.amount == null || i.amount === "") { unpriced.push({ id: i.id, kind: i.kind, label: i.label }); continue; }
    const c = (by[i.currency] ||= { total: 0, refundable: 0, non_recoverable: 0, paid: 0, to_pay: 0 }), a = Number(i.amount);
    c.total = round(c.total + a);
    if (i.refundable) c.refundable = round(c.refundable + a); else c.non_recoverable = round(c.non_recoverable + a);
    if (i.status === "paid") c.paid = round(c.paid + a); else c.to_pay = round(c.to_pay + a);
  }
  return { by_currency: by, unpriced };
}
