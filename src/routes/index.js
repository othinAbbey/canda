import accountRoutes from "./accounts.js";
import assistantRoutes from "./assistant.js";
import chatRoutes from "./chat.js";
import auditRoutes from "./audit.js";
import billingRoutes from "./billing.js";
import boqRoutes from "./boq.js";
import contactRoutes from "./contact.js";
import fileRoutes from "./files.js";
import formRoutes from "./forms.js";
import marketRoutes from "./market.js";
import proposalRoutes from "./proposals.js";
import resourceRoutes from "./resources.js";
import roleRoutes from "./roles.js";
import scheduleRoutes from "./schedule.js";
import sourcingRoutes from "./sourcing.js";
import summaryRoutes from "./summary.js";
import tenderRoutes from "./tenders.js";
import socialRoutes from "./social.js";
import analyticsRoutes from "./analytics.js";
import siteRoutes from "./site.js";
import reminderRoutes from "./reminders.js";
import companyDocRoutes from "./companyDocs.js";

/** One file per area. Routes stay thin: read the request, call one service method, return the result. */
export function registerRoutes(router, svc, ctx) {
  router.get("/api/health", { public: true }, () => ({ ok: true, setup_required: false }));
  // Order matters: tenderRoutes must come before resourceRoutes so "/api/tenders/search" is not read as a tender id.
  for (const register of [accountRoutes, roleRoutes, tenderRoutes, scheduleRoutes, formRoutes, resourceRoutes, summaryRoutes, sourcingRoutes, proposalRoutes, fileRoutes, boqRoutes, billingRoutes, auditRoutes, contactRoutes, marketRoutes, assistantRoutes, chatRoutes, socialRoutes, analyticsRoutes, siteRoutes, reminderRoutes, companyDocRoutes]) register(router, svc, ctx);
}
