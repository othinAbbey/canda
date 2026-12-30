import { HttpError, notFound } from "../errors.js";
import { isTeam } from "../auth/team.js";
import { newId, now } from "../ids.js";
import { createLimiter } from "../http/rateLimit.js";
import * as D from "../domain/analytics.js";

const DAY = 86400_000;

/**
 * Our own, private analytics: feature-use COUNTS per company per day, and a list of crashes. Nothing here goes to an outside company,
 * identifies a person, or keeps anything anyone typed. The report is for the Buildsuite360 team only.
 */
export function createAnalytics({ db, config, clock = () => Date.now() }) {
  const A = config.analytics;
  const limiter = createLimiter({ max: 30, windowMs: 10 * 60_000 });          // crash reports per address per 10 minutes
  const team = (actor) => { if (!isTeam(actor, config)) throw new HttpError(403, "only the Buildsuite360 team can do this"); };
  const day = (ms = clock()) => new Date(ms).toISOString().slice(0, 10);

  async function saveError(source, message, stack, path) {
    const msg = D.scrub(message, 300), pth = path ? D.safePath(path) : null;
    if (!msg || D.NOISE.test(String(message))) return false;
    const fp = D.fingerprint(source, msg, pth), at = new Date(clock()).toISOString();
    const have = (await db.query("SELECT id FROM client_errors WHERE fingerprint = $1", [fp]))[0];
    if (!have) {
      const groups = Number((await db.query("SELECT COUNT(*) AS n FROM client_errors"))[0]?.n ?? 0);
      if (groups >= A.maxErrorGroups) return false;                              // a flood of new kinds cannot fill the database
    }
    await db.query("INSERT INTO client_errors (id, fingerprint, source, message, stack, path, first_seen, last_seen, n) VALUES ($1,$2,$3,$4,$5,$6,$7,$7,1) ON CONFLICT (fingerprint) DO UPDATE SET n = client_errors.n + 1, last_seen = excluded.last_seen",
      [newId(), fp, source, msg, stack ? D.scrub(stack, 1200) : null, pth, at]);
    return true;
  }

  return {
    /** Count one use of a feature. Never throws and never waits: a counting problem must not slow or break the request. */
    usage(user, key) {
      const event = D.EVENTS[key];
      if (!A.usage || !event || !user?.organization_id) return;
      db.query("INSERT INTO feature_use_counts (day, event, organization_id, n) VALUES ($1,$2,$3,1) ON CONFLICT (day, event, organization_id) DO UPDATE SET n = feature_use_counts.n + 1", [day(), event, user.organization_id])
        .catch((e) => console.error("usage count failed:", e.message));
    },

    /** A crash reported by a browser (public: it can happen before sign-in). Small, scrubbed, rate-limited, grouped. */
    async clientError(raw, ip) {
      if (!A.errors) return { ok: true };
      if (limiter.blocked(ip)) throw new HttpError(429, "too many reports");
      limiter.strike(ip);
      let b; try { b = JSON.parse(raw.toString("utf8")); } catch { throw new HttpError(400, "send JSON"); }
      if (!b || typeof b !== "object" || typeof b.message !== "string" || !b.message.trim()) throw new HttpError(400, "message is required");
      if (b.kind !== undefined && !D.KINDS.includes(b.kind)) throw new HttpError(400, "unknown kind");
      await saveError("browser", b.message, typeof b.stack === "string" ? b.stack : null, typeof b.path === "string" ? b.path : null);
      return { ok: true };
    },

    /** An unexpected failure on the server. `where` is the route's pattern (/api/tenders/:id), never the real address. */
    serverError(err, where) {
      if (!A.errors) return;
      saveError("server", `${err?.name || "Error"}: ${err?.message || err}`, err?.stack, where).catch(() => {});
    },

    /** The team's report: feature use, active companies, growth, and crashes. */
    async report(actor, { days } = {}) {
      team(actor);
      const n = Math.min(90, Math.max(1, Number.parseInt(days, 10) || 30)), since = day(clock() - (n - 1) * DAY), sinceTs = new Date(clock() - n * DAY).toISOString();
      const events = (await db.query("SELECT event, SUM(n) AS total, COUNT(DISTINCT organization_id) AS companies FROM feature_use_counts WHERE day >= $1 GROUP BY event ORDER BY total DESC", [since]))
        .map((r) => ({ event: r.event, label: D.EVENT_LABEL[r.event] || r.event, total: Number(r.total), companies: Number(r.companies) }));
      const daily = (await db.query("SELECT day, SUM(n) AS actions, COUNT(DISTINCT organization_id) AS companies FROM feature_use_counts WHERE day >= $1 GROUP BY day ORDER BY day", [since]))
        .map((r) => ({ day: String(r.day).slice(0, 10), actions: Number(r.actions), companies: Number(r.companies) }));
      const bucket = (rows) => { const m = {}; for (const r of rows) { const d = new Date(r.created).toISOString().slice(0, 10); m[d] = (m[d] || 0) + 1; } return Object.entries(m).sort().map(([d, c]) => ({ day: d, count: c })); };
      const count = async (sql, p) => Number((await db.query(sql, p))[0]?.n ?? 0);
      return {
        days: n, since, events, daily,
        growth: {
          companies_total: await count("SELECT COUNT(*) AS n FROM organizations"),
          users_total: await count("SELECT COUNT(*) AS n FROM users WHERE status = 'active'"),
          new_companies: bucket(await db.query("SELECT created FROM organizations WHERE created >= $1", [sinceTs])),
          new_users: bucket(await db.query("SELECT created FROM users WHERE created >= $1", [sinceTs])),
        },
        counting: { usage: A.usage, errors: A.errors },
      };
    },

    async errors(actor) {
      team(actor);
      return (await db.query("SELECT id, source, message, stack, path, first_seen, last_seen, n FROM client_errors ORDER BY last_seen DESC LIMIT 100")).map((r) => ({ ...r, n: Number(r.n) }));
    },
    async clearError(actor, id) {
      team(actor);
      const gone = await db.query("DELETE FROM client_errors WHERE id = $1 RETURNING id", [id]);
      if (!gone.length) throw notFound("not found");
      return { deleted: true };
    },
  };
}
