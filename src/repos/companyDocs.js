import { newId, now } from "../ids.js";
import { one } from "../db/index.js";

const META = "d.id, d.created, d.name, d.mime, d.size, d.sha256, d.kind, d.title, d.issuer, d.expires, d.summary, d.note, d.classified_by, d.uploaded_by, d.task";
const EDITABLE = ["kind", "title", "issuer", "expires", "summary", "note", "classified_by"];

/** The company's reusable documents. Every query is limited to one organization. */
export const companyDocsRepo = (db) => ({
  count: async (org) => Number((await one(db, "SELECT COUNT(*) AS n FROM company_documents WHERE organization_id = $1", [org]))?.n ?? 0),
  list: (org) => db.query(`SELECT ${META}, u.email AS uploader, (SELECT tt.title FROM tender_tasks tt WHERE tt.id = d.task) AS task_title FROM company_documents d LEFT JOIN users u ON u.id = d.uploaded_by WHERE d.organization_id = $1 ORDER BY d.kind, d.created DESC, d.id`, [org]),
  forTask: (task, org) => db.query(`SELECT ${META}, u.email AS uploader FROM company_documents d LEFT JOIN users u ON u.id = d.uploaded_by WHERE d.task = $1 AND d.organization_id = $2 ORDER BY d.created DESC, d.id`, [task, org]),
  meta: (id, org) => one(db, `SELECT ${META} FROM company_documents d WHERE d.id = $1 AND d.organization_id = $2`, [id, org]),
  data: (id, org) => one(db, "SELECT name, mime, size, data FROM company_documents WHERE id = $1 AND organization_id = $2", [id, org]),
  insert: (org, d) => {
    const id = newId();
    return db.query("INSERT INTO company_documents (id, created, organization_id, name, mime, size, sha256, kind, title, issuer, expires, summary, note, classified_by, uploaded_by, task, data) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)",
      [id, now(), org, d.name, d.mime, d.size, d.sha256, d.kind, d.title, d.issuer, d.expires, d.summary, d.note, d.classified_by, d.uploaded_by, d.task || null, d.data]).then(() => id);
  },
  update(id, org, values) {
    const cols = Object.keys(values).filter((c) => EDITABLE.includes(c));                 // column names only ever come from this fixed list
    if (!cols.length) return Promise.resolve(null);
    return one(db, `UPDATE company_documents SET ${cols.map((c, i) => `${c} = $${i + 1}`).join(", ")} WHERE id = $${cols.length + 1} AND organization_id = $${cols.length + 2} RETURNING id`, [...cols.map((c) => values[c]), id, org]);
  },
  remove: (id, org) => one(db, "DELETE FROM company_documents WHERE id = $1 AND organization_id = $2 RETURNING id, name", [id, org]),

  insertCheck: (c) => one(db, "INSERT INTO readiness_checks (id, created, organization_id, tender, created_by, score, verdict, result, library, requirements) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *",
    [newId(), now(), c.organization_id, c.tender, c.created_by, c.score, c.verdict, JSON.stringify(c.result), c.library, c.requirements]),
  latestCheck: (tender, org) => one(db, "SELECT * FROM readiness_checks WHERE tender = $1 AND organization_id = $2 ORDER BY created DESC, id DESC LIMIT 1", [tender, org]),
});
