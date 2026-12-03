/**
 * Rules for the pre-submission bid check. Pure: no AI, no database, no clock of its own.
 * The AI says what it found in the draft documents; THIS code decides what that is allowed to mean. "Covered" must come with evidence,
 * unknown requirements are ignored, anything the AI left out is shown as not checked, and the overall verdict is worked out here,
 * never taken from the AI.
 */
export const STATUSES = ["covered", "partly", "missing", "cannot_tell"];
const SEVERITIES = ["high", "medium", "low"];
const truthy = (v) => v === true || v === 1;
const clip = (v, n) => (v === null || v === undefined ? null : String(v).replace(/\s+/g, " ").trim().slice(0, n) || null);
const DAY = 86400000;

/** Problems that need no AI: the deadline. `today` is YYYY-MM-DD. */
export function ruleFindings({ tender, today }) {
  const out = [];
  const deadline = tender.deadline ? String(tender.deadline).slice(0, 10) : null;
  if (deadline) {
    const left = Math.round((Date.parse(`${deadline}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / DAY);
    if (left < 0) out.push({ severity: "high", text: `The submission deadline (${deadline}) has passed.`, file: null, rule: true });
    else if (left <= 1) out.push({ severity: "medium", text: left === 0 ? `The bid closes today (${deadline}).` : `The bid closes tomorrow (${deadline}).`, file: null, rule: true });
  } else out.push({ severity: "low", text: "This tender has no deadline recorded: check the notice.", file: null, rule: true });
  return out;
}

/**
 * What the AI said -> findings the page can show. `refs` maps the short names the AI saw (R1, R2, ...) to the requirement rows.
 */
export function cleanCheck(raw = {}, refs) {
  const byRef = new Map(Object.entries(refs).map(([k, v]) => [k.toUpperCase(), v]));
  const seen = new Map();
  for (const x of Array.isArray(raw.requirements) ? raw.requirements : []) {
    const req = byRef.get(String(x?.ref || "").trim().toUpperCase());
    if (!req || seen.has(req.id)) continue;                                  // not one of ours, or answered twice: ignore
    const evidence = clip(x.evidence, 240);
    let status = STATUSES.includes(x.status) ? x.status : "cannot_tell";
    if (status === "covered" && !evidence) status = "cannot_tell";           // "covered" has to be shown, not claimed
    seen.set(req.id, { id: req.id, text: req.text, mandatory: truthy(req.mandatory), checklist: req.status, status, evidence, issue: clip(x.issue, 240), file: clip(x.file, 120) });
  }
  const requirements = Object.values(refs).map((r) => seen.get(r.id) || { id: r.id, text: r.text, mandatory: truthy(r.mandatory), checklist: r.status, status: "not_checked", evidence: null, issue: null, file: null });
  const issues = (Array.isArray(raw.other_issues) ? raw.other_issues : []).slice(0, 15)
    .map((i) => ({ severity: SEVERITIES.includes(i?.severity) ? i.severity : "medium", text: clip(i?.text, 300), file: clip(i?.file, 120) })).filter((i) => i.text);
  return { summary: clip(raw.summary, 600), looksLikeBid: raw.documents_look_like_a_bid !== false, requirements, issues };
}

/**
 * ready: every requirement is covered and nothing worrying was found.
 * not_ready: something serious (a high-severity problem, or a mandatory requirement that is missing).
 * nearly: everything else, so something still needs a look.
 */
export function verdictOf({ requirements, issues, rules = [] }) {
  const all = [...issues, ...rules];
  const live = requirements.filter((r) => r.checklist !== "na");
  if (all.some((i) => i.severity === "high") || live.some((r) => r.mandatory && r.status === "missing")) return "not_ready";
  return live.every((r) => r.status === "covered") && !all.some((i) => i.severity === "medium") ? "ready" : "nearly";
}

/** The requirements this check found covered that are still not ticked on the checklist: what "Tick the covered ones" would tick. */
export const tickable = (requirements) => requirements.filter((r) => r.status === "covered" && r.checklist === "pending");

/** A fingerprint of the draft files, so the page can tell when they have changed since a check. */
export const fingerprint = (docs) => docs.map((d) => `${d.name}:${d.sha256}`).sort().join("|");
