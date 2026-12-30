import { auditRepo } from "../repos/audit.js";
import { billingRepo } from "../repos/billing.js";
import { boqRepo } from "../repos/boq.js";
import { catalogRepo } from "../repos/catalog.js";
import { filesRepo } from "../repos/files.js";
import { messagesRepo } from "../repos/messages.js";
import { organizationsRepo } from "../repos/organizations.js";
import { projectStatsRepo } from "../repos/projectStats.js";
import { resourcesRepo } from "../repos/resources.js";
import { usersRepo } from "../repos/users.js";
import { verificationsRepo } from "../repos/verifications.js";
import { rolesRepo } from "../repos/roles.js";
import { createAccounts } from "./accounts.js";
import { createAudit } from "./audit.js";
import { createBilling } from "./billing.js";
import { createBoq } from "./boq.js";
import { createBoqClient } from "./boqClient.js";
import { createContact } from "./contact.js";
import { createFiles } from "./files.js";
import { createForms } from "./forms.js";
import { createMailer } from "./mailer.js";
import { createDocRequests } from "./docRequests.js";
import { createBidCosts } from "./bidCosts.js";
import { createSms } from "./sms.js";
import { createNotifications } from "./notifications.js";
import { createOrganizations } from "./organizations.js";
import { createMarket } from "./market.js";
import { createProposals } from "./proposals.js";
import { createResources } from "./resources.js";
import { createRoles } from "./roles.js";
import { createSchedule } from "./schedule.js";
import { createSourcing } from "./sourcing.js";
import { createSummary } from "./summary.js";
import { createTenderWork } from "./tenderWork.js";
import { createBids } from "./bids.js";
import { createAiClient } from "./aiClient.js";
import { createAssistant } from "./assistant.js";
import { createSiteChat } from "./siteChat.js";
import { createSocial } from "./social.js";
import { createTiktok } from "./tiktok.js";
import { createAnalytics } from "./analytics.js";
import { createSiteUpdates } from "./siteUpdates.js";
import { createReminders } from "./reminders.js";
import { createReceipts } from "./receipts.js";
import { createPrivacy } from "./privacy.js";
import { createMaintenance } from "./maintenance.js";
import { createBidCheck } from "./bidCheck.js";
import { createCompanyDocs } from "./companyDocs.js";
import { createTenders, defaultTenderProviders } from "./tenders.js";
import { createLimiter } from "../http/rateLimit.js";

/** Builds every service from the database and config. The only place that wires repos to services. */
export function createServices({ db, config, secret, boqClient = createBoqClient(config.boq), tenderProviders, aiClient, fetcher }) {
  const users = usersRepo(db), resourcesR = resourcesRepo(db), catalog = catalogRepo(db), auditR = auditRepo(db);
  const audit = createAudit(auditR);
  const limiter = createLimiter({ max: 10, windowMs: 5 * 60_000 });
  const roles = createRoles({ repo: rolesRepo(db), audit });
  const schedule = createSchedule({ db, audit });
  const ai = aiClient ?? createAiClient(config.ai);
  const bids = createBids({ db, audit, ai, fetcher, delayMs: config.ai.delayMs, autoRead: config.ai.autoRead });
  const resources = createResources({ repo: resourcesR, audit, hooks: { tasks: schedule.checkTask }, after: { tenders: (row, before) => bids.onTenderSaved(row, before) } });
  const billing = createBilling({ billing: billingRepo(db), users, audit, config });
  const organizations = createOrganizations({ repo: organizationsRepo(db), audit });
  const mailer = createMailer(config.mail), sms = createSms(config.sms);
  const notifications = createNotifications({ users, mailer, audit });
  const companyDocs = createCompanyDocs({ db, ai, audit, config });
  companyDocs.maxBytes = config.maxUploadMb * 1024 * 1024;
  const svc = {
    companyDocs,
    audit, resources, billing, schedule, roles, organizations, bids,
    accounts: createAccounts({ db, users, roles, audit, config, secret, limiter, mailer, sms, verifications: verificationsRepo(db) }),
    summary: createSummary({ resources, stats: projectStatsRepo(db), audit: auditR, files: filesRepo(db) }),
    sourcing: createSourcing({ resources, catalog }),
    proposals: createProposals({ db, catalog, audit }),
    forms: createForms({ db, audit }),
    files: createFiles({ files: filesRepo(db), resources, audit, config }),
    boq: createBoq({ boq: boqRepo(db), client: boqClient, billing, audit, config }),
    tenders: createTenders({ db, providers: tenderProviders ?? defaultTenderProviders(config), audit, config }),
    tenderWork: createTenderWork({ db, roles, audit, bids, companyDocs }),
    market: createMarket({ db, audit, notify: notifications }),
    contact: createContact({ messages: messagesRepo(db), organizations, audit, limiter }),
  };
  svc.siteUpdates = createSiteUpdates({ db, resources, files: svc.files });
  svc.bidCosts = createBidCosts({ db, bids, audit });
  svc.docRequests = createDocRequests({ db, bids, users, mailer, ai, audit, config });
  svc.bidCheck = createBidCheck({ db, bids, ai, audit, config });
  svc.receipts = createReceipts({ ai, resources, audit, config });
  svc.privacy = createPrivacy({ db, users, accounts: svc.accounts, audit, mailer, config, limiter });
  svc.maintenance = createMaintenance({ db, mailer, audit, config });
  svc.reminders = createReminders({ db, resources, users, bids, mailer, sms, audit, config });
  svc.assistant = createAssistant({ db, ai, services: svc, config });
  svc.social = createSocial({ db, tenders: svc.tenders, ai, audit, config });
  svc.analytics = createAnalytics({ db, config });
  svc.tiktok = createTiktok({ db, users, audit, config, secret });
  svc.siteChat = createSiteChat({ db, ai, resources, assistant: svc.assistant, audit, config });
  return svc;
}
