/**
 * Rules for reading a receipt photo into a draft cost. Pure: no AI, no database. The AI's answer is never trusted as it comes:
 * `cleanReceipt` keeps only known fields, in the right types and sane ranges, and says what the person should double-check.
 */
export const COST_CATEGORIES = ["Materials", "Labour", "Equipment", "Subcontractor", "Transport", "Permits", "Other"];   // the list Budget & Costs uses
const CURRENCIES = ["UGX", "USD", "EUR", "KES", "TZS", "GBP"];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY = 86400000;

const clip = (v, n) => (v === null || v === undefined ? null : String(v).replace(/\s+/g, " ").trim().slice(0, n) || null);

/** The picture formats we read, by what the file starts with (the name and the browser's claim are not trusted). */
export const IMAGE_TYPES = [
  ["image/jpeg", (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ["image/png", (b) => b.subarray(0, 4).toString("hex") === "89504e47"],
  ["image/webp", (b) => b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP"],
  ["image/gif", (b) => b.subarray(0, 3).toString() === "GIF"],
  ["application/pdf", (b) => b.subarray(0, 5).toString() === "%PDF-"],
];
export const imageType = (bytes) => IMAGE_TYPES.find(([, test]) => test(bytes))?.[0] || null;

/** What the AI said -> a draft the person can check, plus the things to look at twice. `today` is YYYY-MM-DD. */
export function cleanReceipt(x = {}, today) {
  const warnings = [];
  const amount = Number(x.total);
  const total = Number.isFinite(amount) && amount > 0 && amount < 1e12 ? Math.round(amount * 100) / 100 : null;
  if (total === null) warnings.push("The total could not be read: type the amount.");
  let date = DATE.test(String(x.date || "")) ? String(x.date) : null;
  if (date) {
    const ms = Date.parse(`${date}T12:00:00Z`), now = Date.parse(`${today}T12:00:00Z`);
    if (Number.isNaN(ms) || ms > now + DAY || ms < now - 800 * DAY) { warnings.push(`The date on the receipt (${date}) looks wrong: check it.`); date = null; }
  } else warnings.push("No date was found on the receipt: today's date is used.");
  const currency = CURRENCIES.includes(String(x.currency || "").toUpperCase()) ? String(x.currency).toUpperCase() : null;
  if (currency && currency !== "UGX") warnings.push(`This receipt is in ${currency}. Costs are kept in Uganda shillings, so change the amount to shillings before saving.`);
  const confidence = ["high", "medium", "low"].includes(x.confidence) ? x.confidence : "low";
  if (confidence !== "high" && total !== null) warnings.push("The receipt was hard to read: check the amount, date and supplier carefully.");
  const items = (Array.isArray(x.items) ? x.items : []).slice(0, 15).map((i) => ({ name: clip(i?.name, 80), quantity: clip(i?.quantity, 20), amount: Number.isFinite(Number(i?.amount)) ? Number(i.amount) : null })).filter((i) => i.name);
  const notes = clip(x.notes, 200);
  return {
    receipt: { supplier: clip(x.supplier, 80), date: date || today, amount: total, currency, item: clip(x.description, 120), category: COST_CATEGORIES.includes(x.category) ? x.category : "Other", items, confidence, notes },
    warnings: notes ? [...warnings, notes] : warnings,
    dateFound: !!date,
  };
}

/** A cost already recorded that looks like this receipt: same amount, a date within a day, same supplier when both have one. */
export function findDuplicate(receipt, costs) {
  if (receipt.amount === null) return null;
  const day = (d) => Date.parse(`${String(d).slice(0, 10)}T12:00:00Z`);
  const same = (a, b) => !a || !b || String(a).toLowerCase().includes(String(b).toLowerCase()) || String(b).toLowerCase().includes(String(a).toLowerCase());
  const hit = costs.find((c) => Math.abs(Number(c.amount) - receipt.amount) < 0.5 && c.date && Math.abs(day(c.date) - day(receipt.date)) <= DAY && same(c.supplier, receipt.supplier));
  return hit ? { id: hit.id, item: hit.item, amount: Number(hit.amount), date: String(hit.date).slice(0, 10), supplier: hit.supplier || null } : null;
}
