import { RESOURCES } from "../domain/resources.js";
import { newId, now } from "../ids.js";
import { one } from "../db/index.js";

const q = (name) => `"${name}"`;                       // quote identifiers ("end" and "date" are SQL keywords)
const owned = (table) => !!RESOURCES[table].org;          // has its own organization_id column
const viaProject = (table) => !!RESOURCES[table].projectOf && !owned(table);
const known = (table) => { if (!RESOURCES[table]) throw new Error(`unknown resource ${table}`); return q(table); };

const CEILING = 20000;                                   // no list ever returns more rows than this in one answer
const page = ({ limit, offset } = {}) => ` LIMIT ${Math.min(CEILING, Math.max(1, Math.trunc(Number(limit)) || CEILING))} OFFSET ${Math.max(0, Math.trunc(Number(offset)) || 0)}`;
/** Tables that belong to a company are never read or changed without saying which company: a missing id is a bug, not "everyone". */
const needOrg = (table, organizationId) => { if (!organizationId && (owned(table) || viaProject(table))) throw new Error(`${table}: organization id is required`); };

/** Generic data access for every table in RESOURCES. Table and column names come from that fixed list, never from input. */
export const resourcesRepo = (db) => ({
  list(table, { project, organizationId, limit, offset } = {}) {
    const t = known(table); needOrg(table, organizationId);
    const pg = page({ limit, offset });
    if (owned(table) && organizationId) {
      return db.query(`SELECT * FROM ${t} WHERE "organization_id" = $1 ORDER BY "id"${pg}`, [organizationId]);
    }
    if (viaProject(table) && organizationId) {
      const params = project ? [organizationId, project] : [organizationId];
      return db.query(`SELECT r.* FROM ${t} r JOIN projects p ON p.id = r."project" WHERE p.organization_id = $1${project ? ' AND r."project" = $2' : ""} ORDER BY r."id"${pg}`, params);
    }
    return project ? db.query(`SELECT * FROM ${t} WHERE "project" = $1 ORDER BY "id"${pg}`, [project]) : db.query(`SELECT * FROM ${t} ORDER BY "id"${pg}`);
  },
  get(table, id, organizationId) {
    const t = known(table); needOrg(table, organizationId);
    if (owned(table) && organizationId) return one(db, `SELECT * FROM ${t} WHERE "id" = $1 AND "organization_id" = $2`, [id, organizationId]);
    if (viaProject(table) && organizationId) {
      return one(db, `SELECT r.* FROM ${t} r JOIN projects p ON p.id = r."project" WHERE r."id" = $1 AND p.organization_id = $2`, [id, organizationId]);
    }
    return one(db, `SELECT * FROM ${t} WHERE "id" = $1`, [id]);
  },
  insert(table, values, userId = null, organizationId = null) {
    needOrg(table, organizationId);
    const row = { id: newId(), created: now(), created_by: userId, ...values, ...(owned(table) ? { organization_id: organizationId } : {}) };
    const cols = Object.keys(row);
    return one(db, `INSERT INTO ${known(table)} (${cols.map(q).join(",")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(",")}) RETURNING *`, Object.values(row));
  },
  update(table, id, values, organizationId) {
    needOrg(table, organizationId);
    const row = { ...values, updated: now() }, cols = Object.keys(row);
    const params = [...Object.values(row), id];
    let where = `"id" = $${cols.length + 1}`;
    if (organizationId && owned(table)) { params.push(organizationId); where += ` AND "organization_id" = $${params.length}`; }
    else if (organizationId && viaProject(table)) {
      params.push(organizationId);
      where += ` AND "project" IN (SELECT id FROM projects WHERE organization_id = $${params.length})`;
    }
    return one(db, `UPDATE ${known(table)} SET ${cols.map((c, i) => `${q(c)} = $${i + 1}`).join(", ")} WHERE ${where} RETURNING *`, params);
  },
  remove(table, id, organizationId) {
    needOrg(table, organizationId);
    const params = [id];
    let where = `"id" = $1`;
    if (organizationId && owned(table)) { params.push(organizationId); where += ` AND "organization_id" = $2`; }
    else if (organizationId && viaProject(table)) {
      params.push(organizationId);
      where += ` AND "project" IN (SELECT id FROM projects WHERE organization_id = $2)`;
    }
    return one(db, `DELETE FROM ${known(table)} WHERE ${where} RETURNING *`, params);
  },
});
