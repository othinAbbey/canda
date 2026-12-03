const truthy = (v) => v === true || v === 1;

/**
 * Tells people at OTHER companies about new activity in the shared subcontracts marketplace (src/services/market.js),
 * by email, only those who chose to hear about it (see accounts.js: notify_subcontracts / notify_subcontractors,
 * asked at sign-up and changeable under Team & Security) and whose email is verified.
 *
 * Best-effort: a mail failure here must never stop a listing from being posted (market.js awaits this wrapped in a
 * catch); and one recipient's failure must never stop the others from being told (Promise.allSettled below).
 */
export function createNotifications({ users, mailer, audit }) {
  return {
    async onListing(listing) {
      const flag = listing.kind === "subcontract" ? "notify_subcontracts" : "notify_subcontractors";
      const to = (await users.notifiableCandidates(listing.organization_id)).filter((u) => truthy(u[flag]));
      if (!to.length) return;
      const who = listing.company_name || "A company";
      const subject = listing.kind === "subcontract" ? `New subcontract: ${listing.title}` : `New subcontractor available: ${listing.title}`;
      const text = (listing.kind === "subcontract"
        ? `${who} is offering subcontract work: ${listing.title} (${listing.trade}).`
        : `${who} is now available for subcontract work: ${listing.title} (${listing.trade}).`)
        + "\n\nSee it and respond on Buildsuite360, under Subcontracts.\n\nTurn these emails off any time under Team & Security.";
      const results = await Promise.allSettled(to.map((u) => mailer.send({ to: u.email, subject, text })));
      const failed = results.filter((r) => r.status === "rejected").length;
      if (failed) await audit.log(null, { action: "update", entity: "market_listings", id: listing.id, summary: `${failed} of ${to.length} marketplace notification emails failed for "${listing.title}"` });
    },
  };
}
