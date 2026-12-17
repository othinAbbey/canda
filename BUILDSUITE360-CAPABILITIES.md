# Buildsuite360: what it can do

Buildsuite360 is a construction management, tendering and marketplace platform built for contractors in Uganda and East Africa. One workspace covers the whole life of a job: finding a tender, deciding whether to bid, preparing the bid, winning it, running the site, and getting paid.

- **Website and app:** https://buildsuite360.org (works on a phone, including with no signal)
- **API:** https://api.buildsuite360.org
- **Technology:** Next.js website on Netlify, Node.js API on Render, PostgreSQL database

> **The rule behind all the AI:** it prepares, reminds and asks. People decide. Nothing submits a bid, commits a price, pays anyone, awards a subcontract or deletes records on its own.

## Contents

1. [Tenders and bidding](#1-tenders-and-bidding)
2. [Company documents and bid readiness](#2-company-documents-and-bid-readiness)
3. [Project management](#3-project-management)
4. [Site work and the phone app](#4-site-work-and-the-phone-app)
5. [Quantities, BOQ and material costs](#5-quantities-boq-and-material-costs)
6. [Subcontracts marketplace](#6-subcontracts-marketplace)
7. [People, roles and companies](#7-people-roles-and-companies)
8. [AI and automation](#8-ai-and-automation)
9. [Marketing and social](#9-marketing-and-social)
10. [Security](#10-security)
11. [Legal and data protection](#11-legal-and-data-protection)
12. [Plans and billing](#12-plans-and-billing)
13. [Technical overview](#13-technical-overview)
14. [Not built yet](#14-not-built-yet)
15. [More documentation](#15-more-documentation)

---

## 1. Tenders and bidding

| Capability | What it does |
|---|---|
| **Tender search** | Searches World Bank, African Development Bank, UNDP and Uganda eGP notices live, plus **Buildsuite360 listings**: tenders the team adds by hand or from a photo of a newspaper notice, visible to every company. Filter by country, keyword and source. Results are merged newest first. |
| **Tender pipeline** | Track every tender through *saved, interested, bidding, submitted, won, lost, dismissed*. Each carries a value and currency (UGX, USD, EUR, KES, TZS). Totals are shown per currency and are never converted or mixed. |
| **Saved searches** | Shared with the team. |
| **AI bid reading** | Reads a tender notice and its documents. Fills in the requirements checklist, deadline, bid security, site visit and fee. Items it adds are marked "found by the AI" and can be removed. |
| **Requirements checklist** | Every requirement can be assigned, tracked and ticked off. |
| **Tender tasks** | A general PM assigns work to a project manager, with a due date, priority and notes. General PMs are copied in automatically. Assignees update status and notes. |
| **Task documents** | The assignee uploads documents against a task. They are also stored in Company Documents and can be viewed from the task. |
| **Pre-submission bid check** | Press **Check my bid**. The draft bid is compared with the requirements checklist. You see what is covered, missing or wrong, with the evidence. |
| **Deadline reminders** | The people on a bid are reminded 7, 3 and 1 days before it closes and on the day. Each reminder says which requirements are still not ready. |
| **Requirement follow-ups** | A bot asks "How far are we with the bank statement? It was due by end of day." |
| **Tender readiness** | Rates how ready the company is for a given tender (see section 2). |

## 2. Company documents and bid readiness

- Upload company documents once: registration, tax clearance, licences, insurance, bank statements, financial accounts, past contracts, CVs, equipment lists, health and safety policy and more.
- The AI labels each upload (type, issuer, validity dates) and you can correct it.
- Expiry dates are tracked. A document that expires before a tender's deadline is flagged.
- **How ready are we?** For any tender the AI reads the requirements and matches them to the library. Each requirement comes out as *ready, expiring, missing or unclear*. The score and verdict are calculated in code from those results, not decided by the AI.
- A rule-based matcher works without an AI key.
- Most documents are the same from tender to tender. Documents that differ per tender can be uploaded against that tender's tasks.

## 3. Project management

| Capability | What it does |
|---|---|
| **Projects** | Client, location, budget, dates and status. |
| **Tasks and schedule** | MS Project-style scheduling with working days, milestones and summary tasks. Dependencies are FS, SS, FF and SF with lag. Shows float and the critical path. Saves a baseline and reports finish variance in working days. The workweek can be Mon–Fri, Mon–Sat or every day. |
| **Gantt chart** | Visual schedule. |
| **Budget and costs** | Record costs against projects. Budget versus spend, with a forecast. |
| **Site logs** | Daily record of weather, workers, work done, delays, visitors and safety. |
| **Issues** | Track problems through to closure. |
| **Project health** | Every project shows green, amber or red with the reasons. |
| **Portfolio summary and reports** | Progress, schedule, budget, forecast, issues and site logs per project and across all projects. |
| **Documents** | Upload and download plans, contracts and photos per project. |
| **Forms** | Reusable forms. |
| **Approvals** | Review and approve submissions. |
| **Subcontracts** | Track subcontractors and agreements. |
| **Reminders** | Set by hand or by asking the assistant. |
| **Audit trail** | An append-only record of who changed what and when. Filter by project, record, action or person. |
| **Export** | Download everything as JSON. |

## 4. Site work and the phone app

- **Offline site updates:** logs, issues, expenses and photos are saved on the phone with no signal and sent automatically when a connection returns.
- **Receipt reading:** photograph a receipt and the AI drafts a cost. You check it before it is saved.
- **Site chat:** a project chat for the team. The bot can draft a site log or issue from messages, and you confirm it.
- **Location picker** for site positions.

## 5. Quantities, BOQ and material costs

- **Material catalog:** materials, suppliers, locations and rates. It is shared across companies, and the team suggests additions which an admin approves.
- **Quantity calculator:** enter structure and dimensions in metres (with mix and wastage) and get priced material lines.
- **BOQ from a plan:** upload a PDF and get a bill of quantities as Excel and PDF. Failed jobs can be retried. Each person sees only their own jobs.
- **Rate book:** edit BOQ rates (needs the `boq:rates` right).

## 6. Subcontracts marketplace

A shared board that every company sees on purpose.

- Post **subcontract work** or **availability** (crew, equipment).
- Filter by trade, region and keyword.
- Apply or send an enquiry with a message, price and contacts. Each company gets one response per listing, and sending again edits it.
- The poster shortlists, accepts or declines. Responses are visible only to the poster and the responder.
- Opted-in people at other companies get an email about new listings.

## 7. People, roles and companies

- **Companies:** every company has a private workspace. Projects, documents, forms, tenders, audit trail and inbox are never visible to another company, and another company's IDs answer 404.
- **Roles by permission:** Administrator, General Project Manager, Project Manager, Viewer and Customer are built in. Admins create their own roles and pick the exact rights. Rights are checked by permission name, never by role name.
- **Team management:** invite users, change roles, disable or delete them, and issue one-time password-reset codes. The last administrator cannot be removed.
- **Company settings:** name and logo.
- **Sign-in:** email and password with verification of the email and phone number. "Sign out everywhere" ends all sessions.

## 8. AI and automation

| # | Automation | Level |
|---|---|---|
| 1 | Tender search | Tell |
| 2 | AI bid reading | Act and report |
| 3 | Bid-deadline reminders | Tell |
| 4 | Requirement follow-ups | Tell |
| 5 | Reminders you set | Tell |
| 6 | Project assistant (answers from your live data and proposes changes to confirm) | Draft and wait |
| 7 | Site chat bot | Draft and wait |
| 8 | Receipt reading | Draft and wait |
| 9 | Offline site updates | Act and report |
| 10 | Notice photo to advert | Draft and wait |
| 11 | Daily social post draft | Draft and wait |
| 12 | Advert voice-over | On request |
| 13 | Marketplace emails | Tell |
| 14 | Sign-up verification | Tell |
| 15 | Pre-submission bid check | Draft and wait |
| 16 | Company documents and tender readiness | Draft and wait |

**Trust levels:** *Tell* changes no records. *Draft and wait* prepares a change that a person confirms. *Act and report* makes a visible, undoable change. Nothing is above level 2. The AI output is validated in code before use. Without an AI key, rule-based fallbacks keep the basics working.

## 9. Marketing and social

- **Advert maker:** turn a photo of a newspaper notice into an advert, with a voice-over (Azure speech key needed).
- **Daily social post draft:** a morning video draft of new tenders and subcontracts.
- **Public website:** home, about, services, gallery, pricing, contact (with a spam trap and rate limit) and the project pages.

## 10. Security

Full detail is in `docs/SECURITY.md`.

- **Server-side access control** on every route, checked by permission and company. This is verified by an automatic test that calls every route with no token and with a wrong-company token.
- **No mass assignment:** records accept only declared fields. Server-owned fields (id, owner, company, timestamps, status) cannot be set from outside.
- **Data validation:** length limits, real dates, ordered date pairs, non-negative amounts, percentages 0–100, allowed status values and https-only links.
- **Sign-in protection:** limits per account and per address, a signed token revoked on password change or sign-out-everywhere, and passwords hashed with scrypt.
- **Browser protection:** CSP, HSTS, no framing, no content sniffing, strict referrer policy, safe redirects, https-only links and CSV exports that neutralise spreadsheet formulas.
- **Cache control:** signed-in pages and API answers are `private, no-store`. Hashed static assets are long-lived and immutable.
- **Quiet errors:** generic 404 and 500 pages, no stack traces, no framework or version headers, and no source maps.
- **Logging** of every 401 and 403 with no passwords, tokens or query strings.
- **Tests:** 395 automated tests pass. `npm audit` on the API shows 0 vulnerabilities.

## 11. Legal and data protection

Full detail is in `docs/COMPLIANCE.md`. It is not legal advice.

- Terms of Service, Privacy Policy and Cookie Policy pages. The site sets no cookies.
- Acceptance and 18+ confirmation recorded with version and time. Everyone must re-accept when the terms change, and the server enforces this on every route.
- Account deletion with a 14-day grace period, and whole-company deletion when the last person leaves.
- "Download my data" as JSON.
- Retention job that removes data kept long enough.
- Marketplace emails are opt-in. Nothing is pre-ticked.

## 12. Plans and billing

Subscription plans and usage limits exist, but **nothing is charged today** and no payment details are held. Limits apply only when `ENFORCE_PLAN_LIMITS=true`. Payments are connected in `services/billing.js`.

## 13. Technical overview

| Area | Detail |
|---|---|
| Front end | Next.js 13 (pages router), React |
| API | Node 22, custom HTTP router, one runtime dependency (`pg`) |
| Database | PostgreSQL (SQLite in tests), 31 numbered migrations |
| Layers | routes (HTTP only), services (business rules), repos (all SQL), domain (pure logic) |
| Hosting | Netlify (site), Render (API and database) |
| Tests | 395 automated tests, no database server needed |
| Run locally | `npm install`, copy `.env.example` to `.env`, `npm start` (applies migrations, listens on port 8100) |

Run `npm run reset-admin -- you@example.com` if you are locked out of the first admin account.

## 14. Not built yet

- New-tender alerts with a go/no-go score.
- Friday progress report emailed automatically.
- Quotation requests (RFQ) to suppliers.
- BOQ pricing drafts from the rate book.
- Voice notes to site logs.
- Bid document drafting (cover letter, company profile, method statement).
- Task due-date follow-ups.
- Online payments.
- Sessions in HttpOnly cookies (tokens are in browser storage today).

## 15. More documentation

| File | Contents |
|---|---|
| `README.md` | Setup and code layout |
| `docs/API.md` | Every endpoint, role and permission |
| `docs/AUTOMATION.md` | Each automation, its settings, timers, costs and safety limits |
| `docs/SECURITY.md` | Security review, fixes, headers and remaining items |
| `docs/COMPLIANCE.md` | Legal and data protection, and the pre-launch checklist |
