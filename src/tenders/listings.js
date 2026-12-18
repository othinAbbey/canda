import { matches, mentions } from "./feedTools.js";

/**
 * Tenders the Buildsuite360 team lists by hand (typed in, or read from a photo of a notice). They are shared with every
 * company, so they appear in the tender search next to World Bank, AfDB, UNDP and eGP. Notices whose deadline has passed
 * drop off the list; ones with no stated deadline stay for 60 days.
 * `live` tells the search not to keep answers in memory: a newly listed tender must show at once.
 */
export const LISTINGS_ID = "buildsuite360";

export function createListingsProvider({ db, clock = () => new Date() }) {
  return {
    id: LISTINGS_ID, live: true,
    name: "Buildsuite360 listings",
    note: "Tenders and notices listed by the Buildsuite360 team, including ones taken from newspapers.",
    async search({ q = "", country = "", rows = 50, offset = 0 } = {}) {
      const day = clock().toISOString().slice(0, 10), old = new Date(clock().getTime() - 60 * 86400000).toISOString().slice(0, 10);
      // Only the date column is compared in SQL (the same on PostgreSQL and the test database); the 60-day rule for notices with no deadline is applied here.
      const found = (await db.query("SELECT * FROM listed_tenders WHERE deadline IS NULL OR deadline >= $1", [day]))
        .filter((r) => r.deadline || String(r.published || r.created).slice(0, 10) >= old);
      const all = found.map((r) => ({
        source: LISTINGS_ID, external_id: r.id, title: r.title, buyer: r.buyer || null, country: r.country || null, type: r.type || null, method: r.method || null,
        published: r.published ? String(r.published).slice(0, 10) : String(r.created).slice(0, 10), deadline: r.deadline ? String(r.deadline).slice(0, 10) : null,
        description: [r.reference ? `Reference: ${r.reference}` : "", r.description || ""].filter(Boolean).join(". ") || null, url: r.url || null,
      })).filter((t) => mentions(`${t.title} ${t.country}`, country) && matches(`${t.title} ${t.buyer} ${t.description} ${t.reference}`, q));
      all.sort((a, b) => String(b.published || "").localeCompare(String(a.published || "")));
      return { total: all.length, items: all.slice(offset, offset + rows) };
    },
  };
}
