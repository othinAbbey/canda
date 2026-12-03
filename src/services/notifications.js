import { createLimiter } from "../http/rateLimit.js";

const truthy = (v) => v === true || v === 1;
const oneLine = (v, n = 160) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/**
 * Tells people at OTHER companies about new activity in the shared subcontracts marketplace (src/services/market.js),
 * by email, only those who chose to hear about it (see accounts.js: notify_subcontracts / notify_subcontractors,
 * asked at sign-up and changeable under Team & Security) and whose email is verified.
 *
 * Best-effort: a mail failure here must never stop a listing from being posted (market.js awaits this wrapped in a
 * catch); and one recipient's failure must never stop the others from being told (Promise.allSettled below).
 */
export function createNotifications({ users, mailer, audit }) {
  // One company can email everyone else about at most 5 new listings an hour: a stolen or careless account can't be used to spam the whole marketplace.
  const perCompany = createLimiter({ max: 5, windowMs: 3_600_000 });
  return {
    async onListing(listing) {
      if (perCompany.blocked(listing.organization_id)) return;
      perCompany.strike(listing.organization_id);
      const flag = listing.kind === "subcontract" ? "notify_subcontracts" : "notify_subcontractors";
      const to = (await users.notifiableCandidates(listing.organization_id)).filter((u) => truthy(u[flag]));
      if (!to.length) return;
      const who = oneLine(listing.company_name, 80) || "A company", title = oneLine(listing.title), trade = oneLine(listing.trade, 80);
      const subject = listing.kind === "subcontract" ? `New subcontract: ${title}` : `New subcontractor available: ${title}`;
      const text = (listing.kind === "subcontract"
        ? `${who} is offering subcontract work: ${title} (${trade}).`
        : `${who} is now available for subcontract work: ${title} (${trade}).`)
        + "\n\nSee it and respond on Buildsuite360, under Subcontracts.\n\nTurn these emails off any time under Team & Security.";
      const results = await Promise.allSettled(to.map((u) => mailer.send({ to: u.email, subject, text })));
      const failed = results.filter((r) => r.status === "rejected").length;
      if (failed) await audit.log(null, { action: "update", entity: "market_listings", id: listing.id, summary: `${failed} of ${to.length} marketplace notification emails failed for "${listing.title}"` });
    },
  };
}
