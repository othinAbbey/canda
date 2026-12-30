import { ValidationError } from "../errors.js";

/**
 * Rules for legal acceptance, deletion and retention. Pure: no database, no clock of its own.
 * The text of the Terms, Privacy Policy and Cookie Policy lives in the website; the VERSIONS live in the server settings, and a
 * person has to have accepted the current ones (and confirmed they are 18 or older) to use the service.
 */
export const MIN_AGE = 18;
export const DAY = 86400000;

/** Does this person still have to accept the current terms? (A false `requireAcceptance` switches the whole rule off, e.g. in tests.) */
export const needsAcceptance = (user, legal) => !!legal.requireAcceptance
  && (user.terms_version !== legal.termsVersion || user.privacy_version !== legal.privacyVersion || !user.age_confirmed_at);

/** The two boxes a person must tick. Both are explicit: nothing is assumed from silence. */
export function cleanAcceptance(body = {}) {
  if (body.accept_terms !== true) throw new ValidationError("you need to accept the Terms of Service and the Privacy Policy to continue");
  if (body.confirm_age !== true) throw new ValidationError(`you need to confirm that you are ${MIN_AGE} or older to use this service`);
}

/**
 * How long each kind of data is kept. Everything else (a company's projects, tenders, files...) is kept until the company deletes it
 * or deletes its account. `audit` and `contact` can be changed in the settings (0 = keep).
 */
export const retentionPolicy = (config) => ({
  audit_days: config.retention.auditDays,                 // the audit trail: who did what
  contact_days: config.retention.contactDays,             // messages sent through the public Contact form
  reminders_days: 180,                                    // reminders that have already gone out
  assistant_actions_days: 90,                             // the assistant's confirmed or cancelled proposals
  site_updates_days: 90,                                  // the phone app's "already received" markers
  usage_days: 730,                                        // usage counters
  analytics_days: config.retention.analyticsDays,         // our own feature-use counts (docs/COMPLIANCE.md)
  verification_codes: "removed once used or expired",
  deletion_grace_days: config.legal.deleteGraceDays,
});

/** What the public is told about who runs the service. Blank settings stay blank: the website shows them as "to be completed". */
export const publicLegal = (config) => ({
  terms_version: config.legal.termsVersion,
  privacy_version: config.legal.privacyVersion,
  controller: config.legal.controller,
  min_age: MIN_AGE,
  retention: retentionPolicy(config),
});
