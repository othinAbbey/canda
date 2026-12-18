import { EMAIL } from "../services/aiClient.js";

export const PURPOSE_LABEL = { documents_request: "for the bid documents", bid_submission: "for submitting the bid", inquiries: "for questions and clarifications", payment: "for payment", other: "other", unknown: "purpose not stated" };

/** How bid documents are obtained, and what each way needs from us. */
export const ACCESS = {
  free_download: { label: "Free: download from a website", email: false, paid: false },
  free_email: { label: "Free: request by email", email: true, paid: false },
  paid_email: { label: "Bought: request by email, then send proof of payment", email: true, paid: true },
  paid_other: { label: "Bought: pay at an office, bank or portal", email: false, paid: true },
  collect: { label: "Free: collect at the office", email: false, paid: false },
  email: { label: "Request by email (the notice does not say if there is a fee)", email: true, paid: false },
};

/** A plain address from free text (or null). */
export function cleanEmail(v) {
  const t = String(v ?? "").trim().toLowerCase();
  return t.length <= 120 && EMAIL.test(t) ? t : null;
}

/** For the built-in reader (no AI key): the first address, a download link, and free or paid, from the notice text. */
export function readAccess(text) {
  const t = String(text || "");
  const email = [...t.matchAll(/[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)].map((m) => cleanEmail(m[0].replace(/\.$/, ""))).find((e) => e && !/^(no-?reply|noreply)@/.test(e)) || null;
  const url = (/https:\/\/[^\s<>"')]+/i.exec(t) || [])[0]?.replace(/[.,;]+$/, "") || null;
  const free = /\b(free of charge|at no (cost|charge)|no fee|free)\b/i.test(t), paid = /\b(non[- ]refundable|fee of|purchase|payment of|upon payment|pay(ing)? (a )?fee|UGX\s?[\d,]{4,}|USD\s?[\d,]{2,})\b/i.test(t);
  const kind = paid && !free ? (email ? "paid_email" : "paid_other") : free ? (email ? "free_email" : url ? "free_download" : null) : email ? "email" : null;
  return { document_access: kind, documents_url: url, contact_email: email };
}

/**
 * What we know about getting the documents: what the AI recorded, and where it recorded nothing (a tender read before this
 * was recorded, or a notice worded in an unusual way), what can be found in the notice text we hold. An address in the notice always
 * lets the person ask, even when we cannot tell whether there is a fee.
 */
export function accessFor(tender, found = {}) {
  const text = [found.how_to_obtain, found.document_fee, found.summary, tender.description, tender.notes].filter(Boolean).join("\n");
  const guess = readAccess(text);
  // Every address with what it is for. A reading made before purposes were recorded (or without the AI) has addresses with no stated purpose.
  const listed = Array.isArray(found.contacts) && found.contacts.length ? found.contacts : [...new Set([found.contact_email, ...[...text.matchAll(/[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)].map((m) => cleanEmail(m[0].replace(/\.$/, "")))].filter(Boolean))].map((email) => ({ email, purpose: "unknown", note: null }));
  const contacts = listed.map((c) => ({ ...c, label: PURPOSE_LABEL[c.purpose] || PURPOSE_LABEL.other }));
  // Who to ask: the address for the documents; else the one for questions; else the only address there is. Never the bid-submission address on its own.
  const pick = contacts.find((c) => c.purpose === "documents_request") || contacts.find((c) => c.purpose === "inquiries") || (contacts.length === 1 && contacts[0].purpose !== "bid_submission" ? contacts[0] : null);
  const email = pick?.email || null;
  const url = found.documents_url || guess.documents_url || null;
  const access = found.document_access || (found.document_fee && email ? "paid_email" : guess.document_access) || (email ? "email" : null);
  return { access, contact_email: email, contact_purpose: pick?.purpose || null, contacts, documents_url: url };
}

const clip = (s, n) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);
/** A polite request used when the AI is off or fails. The person reads and edits it before anything is sent. */
export function templateDraft({ tender, found = {}, company, sender, paid }) {
  const ref = (/Reference:\s*([^.]+)/i.exec(tender.description || "") || [])[1];
  const title = clip(tender.title, 200);
  const subject = clip(`Request for bid documents: ${title}${ref ? ` (${ref.trim()})` : ""}`, 200);
  const lines = [
    `Dear ${clip(tender.buyer, 120) || "Sir or Madam"},`, "",
    `We write on behalf of ${company || "our company"} to request the bid documents for "${title}"${ref ? `, reference ${ref.trim()}` : ""}${tender.deadline ? `, which closes on ${String(tender.deadline).slice(0, 10)}` : ""}.`, "",
    paid
      ? `We understand the documents are issued on payment${found.document_fee ? ` of ${found.document_fee}` : ""}. Please send us the payment details (account name, bank, account number and reference to quote). We will pay and send you the proof of payment so that you can issue the documents to this address.`
      : "We understand the documents are issued free of charge. Please email them to this address, or tell us where we may collect or download them.",
    "", "Kindly also confirm any addenda, the site visit or pre-bid meeting arrangements, and the final submission deadline.", "",
    "Thank you.", "", "Yours faithfully,", clip(sender?.name || sender?.email, 120), company || "",
  ];
  return { subject, body: lines.filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n").trim() };
}

/** Header-safe subject: one line, no control characters. */
export const cleanSubject = (s) => String(s ?? "").replace(/[\x00-\x1f\x7f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
export const cleanBody = (s) => String(s ?? "").replace(/\r\n/g, "\n").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "").trim().slice(0, 6000);
