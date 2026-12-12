import { ValidationError } from "../errors.js";

/**
 * The simple "table of records" resources served by one generic set of routes.
 * Column types: text | number | date | url (https only), a trailing "!" means required.
 * `read` / `write` are permission names (see auth/permissions.js).
 * `org: true`  the table has its own organization_id: rows are private to one company.
 * `projectOf`  the row belongs to a project, so it is private to the project's company.
 */
export const RESOURCES = {
  projects: { read: "projects:read", write: "projects:write", projectOf: "id", org: true,
    cols: { name: "text!", client: "text", location: "text", budget: "number", start: "date", end: "date", manager: "text", status: "text", workweek: "text" } },
  tasks: { read: "projects:read", write: "projects:write", projectOf: "project",
    cols: { project: "text!", title: "text!", assignee: "text", priority: "text", start: "date", due: "date", status: "text",
      duration: "number", percent: "number", milestone: "number", parent: "text", sort_order: "number", baseline_start: "date", baseline_end: "date" } },
  costs: { read: "projects:read", write: "projects:write", projectOf: "project",
    cols: { project: "text!", category: "text", item: "text!", amount: "number!", date: "date", supplier: "text" } },
  logs: { read: "projects:read", write: "projects:write", projectOf: "project",
    cols: { project: "text!", date: "date", weather: "text", workers: "number", work: "text!", delays: "text", visitors: "text", safety: "text" } },
  issues: { read: "projects:read", write: "projects:write", projectOf: "project",
    cols: { project: "text!", type: "text", title: "text!", owner: "text", severity: "text", due: "date", detail: "text", cost: "number", status: "text" } },
  locations: { read: "catalog:read", write: "catalog:write",
    cols: { region: "text!", district: "text!" } },
  materials: { read: "catalog:read", write: "catalog:write",
    cols: { name: "text!", category: "text", unit: "text!", size: "text", description: "text" } },
  suppliers: { read: "catalog:read", write: "catalog:write",
    cols: { name: "text!", contact: "text", phone: "text", location_id: "text", notes: "text" } },
  tenders: { read: "tenders:read", write: "tenders:write", org: true,
    cols: { source: "text", external_id: "text", title: "text!", buyer: "text", country: "text", description: "text", type: "text", method: "text", published: "date", deadline: "date", url: "url", status: "text", notes: "text", value: "number", currency: "text" } },
  tender_searches: { read: "tenders:read", write: "tenders:write", org: true,
    cols: { name: "text!", keywords: "text", country: "text", source: "text" } },
  rates: { read: "catalog:read", write: "catalog:write",
    cols: { material: "text!", supplier: "text", location_id: "text!", price: "number!", note: "text" } },
};
/** The tables that make up "project data" (what /api/data returns). */
export const PROJECT_TABLES = ["projects", "tasks", "costs", "logs", "issues"];

/** Numbers that can never be negative, and ones with their own range. Everything else is held to +/- 1 trillion. */
const NON_NEGATIVE = new Set(["budget", "amount", "price", "workers", "duration", "value", "cost", "sort_order"]);
const RANGE = { percent: [0, 100] };
/** Longest allowed text. Short names and titles are held to 200 characters, free-text notes to 5000. */
const LONG = new Set(["description", "notes", "note", "detail", "work", "delays", "visitors", "safety"]);
const SHORT_MAX = 200, LONG_MAX = 5000;
const PHONE = /^[0-9+()\-\s.]{5,30}$/;
const nice = (col) => col.replace(/_/g, " ");

/** A real calendar date between 1900 and 2100, as YYYY-MM-DD. */
export function isRealDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s)); if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return y >= 1900 && y <= 2100 && dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}
// Pairs that must be in order when both are given.
const ORDER = { projects: [["start", "end"]], tasks: [["start", "due"], ["baseline_start", "baseline_end"]] };

/** Fields no one may set through the generic routes: ownership, identity, rights and system columns. Sending one is refused, not ignored. */
const PROTECTED = new Set(["id", "created", "updated", "created_by", "organization_id", "organization", "org", "org_id", "owner", "owner_id", "user_id", "role", "roles", "permissions", "is_admin", "admin", "approved", "approved_by", "approved_at",
  "password", "password_hash", "token_version", "tenant", "tenant_id", "status_changed_at", "deleted", "deleted_at"]);
/** Allowed values for the columns that are a fixed list (the database enforces most of them too). */
const ENUMS = { projects: { status: ["planning", "active", "on hold", "complete"], workweek: ["mon-sat", "mon-fri", "all"] }, tasks: { status: ["todo", "doing", "done"], priority: ["low", "medium", "high"] },
  issues: { status: ["open", "in review", "closed"] }, tenders: { status: ["saved", "interested", "bidding", "submitted", "won", "lost", "dismissed"] } };

/** Turn a request body into column values: only known columns, "" becomes null, every value checked for type, size, range and sense. */
export function clean(resource, body, { partial = false } = {}) {
  const spec = RESOURCES[resource].cols, out = {};
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ValidationError("send the record as a JSON object");
  for (const key of Object.keys(body)) {
    if (key in spec) continue;
    throw new ValidationError(PROTECTED.has(key) ? `${nice(key)} cannot be set here` : `unexpected field: ${String(key).slice(0, 40)}`);
  }
  for (const [col, def] of Object.entries(spec)) {
    if (!(col in body)) continue;
    const type = def.replace("!", "");
    let v = body[col];
    if (v === "" || v === undefined) v = null;
    if (v !== null) {
      if (type === "number") {
        if (typeof v === "boolean" || (typeof v !== "number" && typeof v !== "string")) throw new ValidationError(`${nice(col)} must be a number`);
        v = typeof v === "string" ? Number(v.trim().replace(/,/g, "")) : v;
        if (!Number.isFinite(v) || Math.abs(v) > 1e12) throw new ValidationError(`${nice(col)} must be a sensible number`);
        if (NON_NEGATIVE.has(col) && v < 0) throw new ValidationError(`${nice(col)} cannot be negative`);
        if (RANGE[col] && (v < RANGE[col][0] || v > RANGE[col][1])) throw new ValidationError(`${nice(col)} must be between ${RANGE[col][0]} and ${RANGE[col][1]}`);
      } else {
        if (typeof v !== "string" && typeof v !== "number") throw new ValidationError(`${nice(col)} must be text`);
        v = String(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();          // control characters have no place in a record
        const max = type === "text" && LONG.has(col) ? LONG_MAX : SHORT_MAX;
        const allowed = ENUMS[resource]?.[col];
        if (allowed && !allowed.includes(v)) throw new ValidationError(`${nice(col)} must be one of: ${allowed.join(", ")}`);
        if (type === "url" ? v.length > 2000 : v.length > max) throw new ValidationError(`${nice(col)} is too long (at most ${type === "url" ? 2000 : max} characters)`);
        if (type === "url" && !/^https:\/\/[^\s<>"']+$/i.test(v)) throw new ValidationError(`${nice(col)} must be a web address starting with https://`);
        if (type === "date" && !isRealDate(v)) throw new ValidationError(`${nice(col)} must be a real date (YYYY-MM-DD)`);
        if (col === "phone" && v && !PHONE.test(v)) throw new ValidationError("phone must be a phone number (digits, +, spaces, brackets and dashes)");
        if (v === "") v = null;
      }
    }
    out[col] = v;
  }
  for (const [a, b] of ORDER[resource] || []) if (out[a] && out[b] && out[b] < out[a]) throw new ValidationError(`${nice(b)} cannot be before ${nice(a)}`);
  if (!partial) for (const [col, def] of Object.entries(spec)) if (def.endsWith("!") && (out[col] === undefined || out[col] === null)) throw new ValidationError(`${nice(col)} is required`);
  return out;
}
