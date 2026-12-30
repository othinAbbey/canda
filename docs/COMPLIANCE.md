# Legal and data protection

What Buildsuite360 does to protect people's data and your company legally, what you still have to do yourself, and where the gaps are.

> **Read this first.** This is a technical record and a to-do list, **not legal advice**. The Terms of Service, Privacy Policy, Cookie Policy and subscription terms in the app are **drafts written to match what the software really does**. A lawyer who knows Ugandan law (and the law of any other country you sell in) **must review them before you launch**. Nothing here is a guarantee that you comply with any law. The software gives you the machinery; the promises in the texts are yours to keep.

## Contents

1. [What is built](#1-what-is-built)
2. [Before you launch: your checklist](#2-before-you-launch-your-checklist)
3. [How the pieces work](#3-how-the-pieces-work)
4. [What data we hold, why, who gets it, how long](#4-what-data-we-hold-why-who-gets-it-how-long)
5. [Handling a request from a person](#5-handling-a-request-from-a-person)
6. [If something goes wrong: a breach plan](#6-if-something-goes-wrong-a-breach-plan)
7. [Subscriptions: what is true today, and what to build before charging](#7-subscriptions-what-is-true-today-and-what-to-build-before-charging)
8. [Known gaps](#8-known-gaps)

---

## 1. What is built

| Need | What the software does | Where |
|---|---|---|
| **Terms of Service** | Public page, tailored to the product (marketplace, tender information, AI, content, acceptable use, liability, governing law) | `/legal/terms` (`pages/legal/terms.jsx`) |
| **Privacy Policy** | Public page: who we are, what is collected, why and on what basis, AI, who it is shared with and where they are, transfers abroad, retention, rights, security, age, contact | `/legal/privacy` |
| **Cookie Policy** | Public page listing **every** item the site stores in the browser. The site sets **no cookies** | `/legal/cookies` |
| **Cookie notice** | A short notice on first visit; reopenable from the footer ("Cookie settings"). Honest: only essential storage is used, so there is nothing optional to switch on or off | `components/CookieNotice.jsx` |
| **Consent infrastructure** for the future | `hasConsent("analytics")` is `false` until someone opts in. Any future non-essential script must be gated on it | `lib/consent.js` |
| **Terms accepted at sign-up** | Both boxes required (terms and privacy; 18 or older). Recorded with the version and time, one evidence row each | `consents` table, `accounts.register` |
| **Age restriction (18+)** | A required, explicit confirmation at sign-up, in the Terms, in the Privacy Policy; people already signed up or added by an admin must confirm too | `domain/legal.js` |
| **Re-acceptance when terms change** | Change `TERMS_VERSION` / `PRIVACY_VERSION`; everyone must accept again before they can use anything. **Enforced by the server on every route**, so the phone app and the API are covered too, not just the website | `http/app.js` (the gate) |
| **Account deletion** | "Delete my account" in Team & Security. Password + the word DELETE. Signed out everywhere at once. **14-day grace period** (`DELETE_GRACE_DAYS`); signing in again cancels it. Then removed for good | `services/privacy.js`, `services/maintenance.js` |
| **Deleting a whole company** | If the only person in a company deletes their account, the company workspace goes too, with everything in it. An only-administrator in a company with other people must first make someone else an administrator | `services/privacy.js` |
| **Erasure details** | Personal records go; the person's name is removed from the audit trail; messages they sent through the Contact form go; what they added to the company stays with the company, with no name on it | `repos/maintenance.js` |
| **Access and portability** | "Download my data": a JSON file of their profile, consents, reminders, chats, activity and the records they created. Never includes the password hash. Available even before accepting new terms | `GET /api/me/export` |
| **Retention (storage limitation)** | A daily job removes data kept long enough (section 4). Waiting reminders and live codes are never removed early | `services/maintenance.js` |
| **No pre-ticked marketing** | Marketplace emails are **opt-in** (unticked at sign-up and for admin-created accounts). Texts are off until switched on with a verified phone | `accounts.register`, `repos/users.js` |
| **Clear subscriptions** | A public page says plainly that nothing is charged today and no payment details are held, lists the plans (read from the server so it can never promise something the app lacks), and sets out the rules that apply if paid plans start. Plan & Billing says the same | `/pricing`, `pages/pm/billing.jsx` |
| **Who runs the service** | Name, address, contact email, PDPO registration number come from settings and are shown on the legal pages. **A blank one shows as a yellow "[... to be completed]" gap, never an invented value** | `GET /api/legal`, `LEGAL_*` settings |
| **Footer and contact** | Legal links in the footer and sign-up; the Contact form says what happens to the details | |
| **Data protection by design** (already there) | Passwords hashed (scrypt); sessions signed; rate limits on sign-in, codes and sign-ups; role and company scoping on every query; audit trail; verification codes hashed; AI output checked in code before use | `docs/AUTOMATION.md` §6 |

Tests: `tests/legal.test.js` (acceptance, the gate, re-acceptance, deletion, grace period, cancelling, whole-company deletion, export, retention) and `tests/security.test.js`.

---

## 2. Before you launch: your checklist

These are things **only you** (or your lawyer) can do. The software cannot do them for you.

### A. Fill in who you are (settings)
- [ ] `LEGAL_NAME` (the legal entity that runs the service), `LEGAL_ADDRESS`, `LEGAL_EMAIL` (a monitored mailbox for privacy and legal requests), `LEGAL_PHONE` (optional). Set them on **Render's Environment page** too, not only in `.env`.
- [ ] Decide the product name. The legal pages and the acceptance screen say **Buildsuite360** (`LEGAL_PRODUCT`), but the site header and footer still say **"Project Assistant"** (the `PRODUCT` constant in `lib/pm.js`). Pick one name and make them match.

### B. Register and appoint
- [ ] **Register with Uganda's Personal Data Protection Office (PDPO)** as a data controller/processor, as the Data Protection and Privacy Act, 2019 requires of those who collect or process personal data. Put the number in `PDPO_REGISTRATION`. Ask your lawyer about the current process, fees and renewal.
- [ ] **Name a person responsible for data protection** (a data protection officer or a named contact) and make sure the `LEGAL_EMAIL` mailbox reaches them.

### C. Have a lawyer review the texts
Ask them to read all four pages, and especially decide these points, which I drafted as **proposals**:
- [ ] **Limit of liability** (Terms §12): capped at what the user paid in the last 12 months. For free users that is nothing. Is that acceptable and enforceable for your customers?
- [ ] **Governing law and courts** (Terms §13): Uganda.
- [ ] **Lawful bases** (Privacy §3) and the **international transfer basis** (Privacy §6): contracts and consent. Is that enough for transfers to the US and elsewhere?
- [ ] **Response time to people's requests**: the policy says "we aim to answer within 30 days".
- [ ] **Marketplace disclaimer** (Terms §7) and **tender information disclaimer** (Terms §5): you republish notices from public sources.
- [ ] **Refund, price-change and failed-payment promises** on `/pricing`: 30 days' notice of a price rise; refunds only for mistakes or double charges; move to Free (not delete) on failed payment.
- [ ] Whether you need **separate terms for the marketplace**, or a **notice-and-takedown** process (see Known gaps).
- [ ] The **retention periods** in section 4.
- [ ] Whether the people you serve in **other countries** bring other laws (for example the EU or UK GDPR, Kenya's or Tanzania's data protection laws). The policy names Uganda's Act and mentions "similar laws elsewhere", which is not a substitute for checking.

When the lawyer's changes are made, **change `TERMS_VERSION` and `PRIVACY_VERSION`** (to the new date) so that everyone accepts the final texts.

### D. Contracts and checks with the companies that process data for you
- [ ] **Data processing terms** with each provider: Render (hosting and database), Anthropic (AI), Resend (email), Africa's Talking (SMS), Microsoft Azure (speech). Most publish a standard data processing agreement; accept and keep a copy.
- [ ] **Read each provider's current terms on how long they keep your data and whether they use it to train their models.** The Privacy Policy tells users the AI provider processes content to produce results; do not promise more than the provider promises. Update the Privacy Policy if what you learn differs.
- [ ] **Where the database is.** It is hosted in the United States (Oregon). If you must keep Ugandan data in-region, move it, and update the Privacy Policy.
- [ ] **Backups:** find out how long the host keeps backups (deleted data survives in them until they expire) and state it truthfully in the Privacy Policy (§7 currently says "a short time").

### E. Run it properly
- [ ] The live site and API **only over HTTPS**. The Privacy Policy says connections are encrypted.
- [ ] **`REQUIRE_TERMS_ACCEPTANCE` stays on** (it defaults to on; only tests turn it off).
- [ ] **Everyone who already has an account** will be asked to accept the terms once, at their next visit. Warn your users first if you can. Check the gate works on your live site by signing in with a test account.
- [ ] **Existing marketplace-email choices:** accounts made before this change were pre-ticked for marketplace emails. That is not valid consent. **Decide** whether to switch them all off and ask again (a one-line SQL update), or to send each person a notice. I did not change them, because it is your call.
- [ ] Keep `RETENTION_*` and `DELETE_GRACE_DAYS` in line with what the Privacy Policy says. (The policy reads these from the server, so they cannot drift.)
- [ ] Write down your **breach plan** (section 6) and who does what.
- [ ] Record **how you handle people's requests** (section 5) and test it once.

### F. Keep it true
- [ ] **Never add storage or tracking without updating the Cookie Policy** (`STORAGE` table in `pages/legal/cookies.jsx`) **and** gating anything non-essential on `hasConsent()` (`lib/consent.js`).
- [ ] When you add a feature that sends data to a new provider, add it to the Privacy Policy's provider table.

---

## 3. How the pieces work

**Accepting the terms.** The server settings `TERMS_VERSION` and `PRIVACY_VERSION` say which versions are current. A person has accepted when their stored versions match and they have confirmed being 18+. If not, every route except these returns *"please accept the updated Terms of Service and Privacy Policy to continue"*: who am I (`GET /api/me`), accept (`POST /api/me/consent`), download my data, delete my account, the public pages. The website shows an acceptance screen; the phone app tells the person to open the full app. Each acceptance is stored (kind, version, time), so there is a record of what they agreed to and when.

**Publishing new terms.** Change the text, then bump the version (a date). Everyone is asked again.

**Deleting an account.**
1. The person enters their password and types DELETE. We check the password again, and check that this would not leave a company with people but no administrator.
2. The account is marked and **signed out everywhere** (its sign-in tokens stop working). They get an email saying when the deletion will happen.
3. **Signing in again within the grace period cancels it** (and the company's marking too, if they were the only person).
4. After `DELETE_GRACE_DAYS`, the hourly clean-up job finishes it:
   - *A person leaving a company that continues:* their account, personal records (reminders, codes, consents, assistant requests, subscription, usage) go; their name is removed from the audit trail; Contact-form messages they sent go; records they added to the company stay with no author.
   - *A whole company:* the company and everything it owns go (its people, projects, tenders, files, chat, audit trail, inbox).
5. They are emailed that it is done. **It cannot be undone.**

**What the job does not touch:** copies in the hosting provider's backups until those expire; and what the person's company or other companies legitimately hold (for example a marketplace reply they sent to another company stays with the company that received it, unless the whole sending company was deleted).

**Download my data.** One file (JSON): profile (never the password hash), company, consents, subscription, reminders, assistant requests, chat messages, uploaded files (details only), activity, and the records they created. It does not include other people's data or the company's other records.

**The clean-up job** runs hourly inside the API process (`MAINTENANCE_AUTO`). It finishes due deletions every hour, and once a day removes old data. It writes what it did to the server log.

---

## 4. What data we hold, why, who gets it, how long

| Data | Why | Who gets it | Kept |
|---|---|---|---|
| Name, email, role, password (hashed), optional phone | Run the account | Our host; email and SMS providers get the address or number only to deliver a message | Until the account is deleted (+ grace period) |
| Company name, logo, contact details, team | Run the workspace | People in that company | Until the company is deleted |
| Projects, tasks, costs, site logs, issues, files, photos, receipts, draft bids, tenders, chat | The service the company uses | People in that company, by role; the AI provider when an AI feature is used on it | Until the company deletes it or the account |
| Marketplace listings and replies | Marketplace | Listings: other signed-in companies. Replies: only the two companies | Until deleted |
| Audit trail (who did what, when) | Security and accountability for the company | People in that company who may read it | `RETENTION_AUDIT_DAYS` (3 years) |
| Contact-form messages | Reply to the sender | The company whose inbox it is | `RETENTION_CONTACT_DAYS` (1 year) |
| Reminders already sent | Show history | The person | 180 days |
| Assistant requests confirmed or cancelled | Show history | The person | 90 days |
| "Already received" markers from the phone app | Avoid saving an update twice | None | 90 days |
| Usage counters | Plan limits | None | 2 years |
| Feature-use counts | Improving the service (counts per company per day; no names or contents) | None | 400 days (`RETENTION_ANALYTICS_DAYS`) |
| Crash reports | Fixing faults (scrubbed of emails, tokens, numbers and query strings) | None | 90 days after last seen |
| Email and phone verification codes (hashed) | Verify the person | None | Removed when used or expired |
| Acceptance records | Prove what was agreed | None | With the account |
| Server logs (IP address, requests) | Security, running the service | Our host | Per the host's own policy (check it) |

**Processors:** Render (US), Anthropic (US), Resend (US), Africa's Talking (Kenya/Uganda), Microsoft Azure (South Africa).

---

## 5. Handling a request from a person

People can do most things themselves (Team & Security → *Your data*). For anything that arrives by email to `LEGAL_EMAIL`:

1. **Check who is asking.** Reply from the address on the account, or ask them to confirm something only the account holder knows. Never act on an unverified request to hand over or delete someone's data.
2. **Answer within the time you promised** (the policy says 30 days).
3. **Access / copy:** ask them to sign in and press *Download my data*. If they cannot sign in, an administrator of their company can reset their password (Team & Security), then they can do it.
4. **Delete:** the same, *Delete my account*. If they cannot sign in, reset the password first.
5. **Correct:** name and phone can be changed in the app; for other corrections, an administrator can edit, or you can.
6. **Object, restrict, withdraw consent:** switch off the relevant emails or texts in Team & Security (or do it for them), and note it.
7. **Data in a company's workspace** (projects, tenders and so on) belongs to the company: refer the person to that company's administrator unless it is about their own personal data.
8. **Keep a simple log** of each request: date, who, what, what you did, when you answered.

---

## 6. If something goes wrong: a breach plan

A *personal data breach* is a security incident that causes, or could cause, personal data to be lost, stolen, changed or seen by someone who should not see it.

1. **Contain it.** Cut off the cause: change keys and passwords, sign everyone out (changing `TOKEN_SECRET` invalidates every session), block the route, take the service down if you must.
2. **Write down what you know:** what happened, when, what data and whose, how many people, how it was found. Keep logs and evidence; do not delete anything.
3. **Decide who is at risk and how badly.** Passwords are hashed, but treat exposed email addresses, phone numbers and company documents seriously.
4. **Notify.** The Data Protection and Privacy Act, 2019 has a duty to notify the **Personal Data Protection Office** and, where the risk is high, **the people affected**, within a set time. **Ask your lawyer now what the current deadline is** (aim for 72 hours as a working target until you know) and who must be told. Tell affected people plainly: what happened, what data, what to do, who to contact.
5. **Fix and learn.** Fix the cause, check nothing else was affected, record what changed, and update this plan.

Keep a **breach register** (date, summary, people affected, who was notified and when, what changed), even for small incidents.

---

## 7. Subscriptions: what is true today, and what to build before charging

**Today (true, and stated on the site):** every account is Free; nothing is charged; no card or payment details are collected or held; there is nothing to renew or cancel. The public `/pricing` page and Plan & Billing say so, and list the plans from the server.

**The rules `/pricing` promises for paid plans.** The day you introduce a paid plan you must actually do these, and the promises on the page are your commitment:
- [ ] Show the **full price first**, in shillings, as one total including any tax (VAT where it applies), the billing period and what is included.
- [ ] **Explicit opt-in** before anything is charged (a separate, clear action: never a pre-ticked box, never a free plan that silently becomes paid). Keep a record of it.
- [ ] If it **renews automatically**, say so next to the price, show the renewal date, and **email before every renewal**.
- [ ] A **cancel button in Plan & Billing**, as easy as signing up, no fee, effective at the end of the paid period; confirm by email.
- [ ] **Invoices or receipts** for every payment.
- [ ] **30 days' email notice** before any price increase.
- [ ] **Failed payment:** tell the person, give them time, then move them to Free. **Never delete data** over a failed payment.
- [ ] The **refund policy** as written, plus anything the law requires.
- [ ] Update the Privacy Policy (payment provider as a new processor) and Terms, bump the versions, and have a lawyer look at the consumer-protection and tax rules that apply.

---

## 8. Known gaps

Not done. Roughly in order of how much they matter:

1. **Lawyer review** of every text, and the registration, appointments and provider agreements in section 2. The biggest item, and it is not code.
2. **Marketplace emails have no one-click unsubscribe link.** They tell people to turn them off in Team & Security. A direct unsubscribe link in each email is better practice and often a legal requirement; it is a small addition.
3. **Existing users' marketplace-email choices** were pre-ticked before this change (section 2E).
4. **Marketplace moderation:** no "report this listing" button or takedown process for unlawful or misleading listings. If you will host other people's content, you need a way to receive and act on complaints.
5. **No switch for AI per company.** Every company's content can be processed by the AI features when used. A company-level "do not use AI on our data" setting would help privacy-sensitive customers.
6. **No admin tool for requests by email.** People do it themselves in the app; if they cannot sign in, an administrator resets the password first (section 5).
7. **No self-service email change or correction screen** beyond name and phone.
8. **No two-step sign-in (MFA)** and no automatic session-inactivity logout; sessions last 12 hours.
9. **Audit trail and server logs hold IP and activity data** that the Privacy Policy describes in general terms; check what your host actually keeps.
10. **Company-level export:** a company administrator can export project data (`/api/export`), but there is no one-click export of everything a company holds.
11. **Accessibility** of the new screens has not been audited.
12. **Languages:** the texts are English only.
