import crypto from "node:crypto";

/**
 * The only requests that are counted as product usage: "METHOD /route pattern" -> a plain event name. A request is counted
 * only when a signed-in person made it AND it succeeded. Nothing from the request (body, address, query, ids) is kept.
 * tests/analytics.test.js checks every entry here is a real route.
 */
export const EVENTS = {
  "GET /api/tenders/search": "tender_search",
  "POST /api/tenders": "tender_added_to_pipeline",
  "POST /api/tenders/:id/ai_read": "bid_documents_read",
  "POST /api/tenders/:id/documents": "bid_document_added",
  "POST /api/tenders/:id/doc-request/send": "document_request_sent",
  "POST /api/tenders/:id/doc-request/proof/send": "payment_proof_sent",
  "POST /api/tenders/:id/bid-costs/suggest": "bid_costs_worked_out",
  "POST /api/tenders/:id/check": "bid_checked",
  "POST /api/projects": "project_created",
  "POST /api/tasks": "task_created",
  "POST /api/boq/jobs": "boq_started",
  "POST /api/site/photos": "site_photo_added",
  "POST /api/market/listings": "subcontract_listed",
  "POST /api/assistant/chat": "assistant_question",
  "POST /api/files": "file_uploaded",
  "POST /api/forms": "form_created",
  "POST /api/company-documents": "company_document_added",
};

/** Plain-language names for the report. */
export const EVENT_LABEL = {
  tender_search: "Tender searches", tender_added_to_pipeline: "Tenders added to a pipeline", bid_documents_read: "Bid documents read by the AI",
  bid_document_added: "Bid documents uploaded", document_request_sent: "Bid-document requests emailed", payment_proof_sent: "Proofs of payment sent",
  bid_costs_worked_out: "Bid costs worked out", bid_checked: "Bids checked before submission", project_created: "Projects created", task_created: "Tasks created",
  boq_started: "BOQ extractions started", site_photo_added: "Site photos added", subcontract_listed: "Subcontracts listed", assistant_question: "Assistant questions",
  file_uploaded: "Files uploaded", form_created: "Site forms created", company_document_added: "Company documents added",
};

/**
 * Makes a line of error text safe to keep: no emails, tokens, long numbers (phones, ids), or query strings (which can carry
 * codes or addresses). What is left says what broke, not who it happened to.
 */
export function scrub(text, max = 500) {
  return String(text ?? "")
    .replace(/[^\x09\x0a\x20-\x7e\u00a0-\uffff]/g, "")
    .replace(/https?:\/\/[^/\s)'"]+/gi, "")                       // the site address: what is left is the file or page
    .replace(/bearer\s+[\w.~+/=-]+/gi, "Bearer [token]")
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[email]")
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, "[token]")
    .replace(/\?[^\s)'"]*/g, "?…")
    .replace(/#[^\s)'"]*/g, "")
    .replace(/\b[A-Za-z0-9_-]{24,}\b/g, "[id]")
    .replace(/\+?\d[\d\s().-]{6,}\d/g, "[number]")
    .replace(/\b\d{5,}\b/g, "[number]")
    .slice(0, max);
}

/** A page address reduced to its shape: no host, query or fragment, and long ids replaced, so /pm/projects/ab12... is /pm/projects/:id. */
export function safePath(p) {
  let path = String(p ?? "").split(/[?#]/)[0].replace(/^[a-z]+:\/\/[^/]+/i, "");
  if (!path.startsWith("/")) path = "/" + path;
  return path.split("/").map((s) => (/^[0-9a-f-]{16,}$/i.test(s) || /^[A-Za-z0-9_-]{20,}$/.test(s) || /^\d{4,}$/.test(s) ? ":id" : s.replace(/[^\w.:~-]/g, "_"))).join("/").slice(0, 120);
}

/** The same crash from different people is one group: same kind of message (numbers ignored), same place. */
export const fingerprint = (source, message, path) =>
  crypto.createHash("sha256").update(`${source}|${String(message).replace(/\d+/g, "#").slice(0, 200)}|${path}`).digest("hex").slice(0, 32);

/** Crashes that say nothing useful, or that come from outside the site (browser extensions, other people's scripts). */
export const NOISE = /ResizeObserver loop|^Script error\.?$|chrome-extension:|moz-extension:|safari-extension:|Non-Error promise rejection|Loading chunk \d+ failed|Failed to fetch|NetworkError|Load failed|AbortError|cancelled|The operation was aborted/i;
export const KINDS = ["error", "promise", "react"];
