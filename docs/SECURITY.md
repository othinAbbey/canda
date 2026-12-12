# Security audit and remediation report

Scope: the whole API (`canda`) and the website (`canda_front_end_git`), with a focus on the Projects module and every route.
All fixes are enforced on the **server**. Hiding a button on the website is never treated as security.

## 1. What was checked, and how

Every route was traced from the website to the router, the permission check, the service and the SQL. Then attacks were written as tests that go straight to the API the way an attacker would (`tests/accessControl.test.js`, `tests/hardening.test.js`). 390 backend tests pass. The real website was driven in a browser against the hardened API to confirm that adding a project, changing its status and adding a task still work.

## 2. Findings

| # | Finding | Severity | Status |
|---|---|---|---|
| 1 | A tender's `url` accepted `javascript:` and `data:` links, which run code when clicked (stored XSS) | High | Fixed: `https://` only, checked by the server and again when the page builds the link |
| 2 | Open redirect after sign-in (`?next=//evil.com`) | Medium | Fixed: only a path on the site is followed |
| 3 | CSV exports could run formulas in Excel/LibreOffice (`=`, `+`, `-`, `@`, also after spaces, tabs, invisible characters and full-width signs) | Medium | Fixed in `lib/csv.js`; real numbers kept; quotes, commas and newlines escaped |
| 4 | Mass assignment: extra fields on create/update were silently ignored; ownership and rights fields were not refused | Medium | Fixed: protected fields (organization, owner, role, permissions, ids, audit and approval fields) and any unexpected field are refused with a 400 naming the field; the body must be a JSON object |
| 5 | One shared sign-in counter per network address: a few mistyped passwords locked everyone on the same office or mobile network out for 5 minutes, with no explanation | Medium | Fixed: counted per account per connection (10 tries) with a higher limit for the whole connection (60); the answer says how long to wait (`Retry-After`) |
| 6 | Dropped connections behind Render (5 second keep-alive) | Low | Fixed: longer keep-alive and header timeouts |
| 7 | No way to end every session of a person | Low | Added `POST /api/auth/logout-all` (every token issued so far stops working) |
| 8 | Lists had no paging and no ceiling | Low | Added `?limit=` (at most 1000) and `?offset=`; no list returns more than 20,000 rows |
| 9 | Refused requests (401/403) were not logged | Low | Logged as `[security] 403 METHOD /path user=... org=... ip=...`; never the token, password or query string |
| 10 | Missing browser protections | Low | Content-Security-Policy, HSTS, no-framing, no-sniffing, referrer policy on the site; strict headers and HSTS on the API |
| 11 | Free-text status and fixed-list fields | Low | Checked against the allowed values for projects, tasks, issues and tenders (the database enforces them too) |
| 12 | Dependencies with known issues | Mixed | API: 0. Site: Next.js 13.5.4 upgraded to 13.5.11 and safe fixes applied; see section 5 |
| 13 | Repository functions would return every company's rows if an organization id were ever missing | Defence in depth | Fixed: a missing organization id now stops the request instead of widening it |

Checked and found **already sound**: authentication on every route, the permission check on every route that names one, company separation on projects and everything under them (tasks, costs, logs, issues, files, audit, summary, export), SQL (bound values everywhere), password hashing (scrypt), signed tokens that expire and stop working after a password change, the same answer for an unknown email and a wrong password, and error messages that show no database details.

## 3. Files changed

API: `src/domain/resources.js`, `src/repos/resources.js`, `src/repos/users.js`, `src/routes/resources.js`, `src/routes/accounts.js`, `src/services/resources.js`, `src/services/accounts.js`, `src/http/app.js`, `src/http/rateLimit.js`, `src/errors.js`, `src/repos/boq.js`.
Site: `lib/csv.js`, `lib/safe.js`, `pages/pm/login.jsx`, `pages/pm/tenders.jsx`, `pages/pm/social.jsx`, `components/pm/TaskProgress.jsx`, `next.config.js`, `package.json`, `package-lock.json`.
Tests: `tests/accessControl.test.js`, `tests/hardening.test.js`.
No database migration was needed for the security fixes.

## 4. What the tests prove (`tests/accessControl.test.js`)

- Every route that is not public refuses a visitor who is not signed in (401). The only public routes are health, legal, plans, sign-up, sign-in, password reset and contact; a new public route fails the test until someone confirms it.
- Every route that names a permission refuses a signed-in person who lacks it (403), checked automatically for all of them.
- Forged, tampered, empty and expired tokens are refused; a token from before a password change, or after "sign out everywhere", stops working.
- A viewer or plain user cannot create, change or delete projects or anything inside them, and nothing changes when they try.
- Another company's projects, tasks, costs, logs, issues, files, audit trail, data and export cannot be read, changed, deleted or attached to, by id or by filter; odd ids (SQL, `../`) just find nothing.
- Protected and unexpected fields are refused on create and update, and a project cannot be moved to another company.
- Invalid statuses are refused everywhere; a status change is recorded with who and from/to.
- Responses never include password hashes or token versions; login answers are the same for unknown and known emails.
- Paging works and is capped; errors show no database details; refused requests are logged without tokens.
- CSV formula payloads (including hidden-character and full-width variants) are neutralised and numbers are kept.

## 5. Remaining concerns (not fixed, or not verifiable here)

- **Next.js critical advisory (Server Actions SSRF).** This app uses the pages router and no Server Actions, so it cannot be reached. The fix is a major upgrade (Next 16); plan it separately.
- **Netlify plugin v4 and image tooling (`ipx`, `sharp`).** Remove `@netlify/plugin-nextjs` from `package.json` so Netlify uses its current built-in support, after the `styled-jsx` fix is confirmed on a deploy.
- **Sign-in token is kept in the browser's local storage**, not an HttpOnly cookie. There is no CSRF exposure, but a script injected into the site could read it. The Content-Security-Policy and the link and redirect fixes reduce that risk. Moving to an HttpOnly cookie is a larger change (it needs same-site hosting of site and API).
- **Rate limits are in memory** and reset when the API restarts, and are per server process.
- **Status changes are not limited to particular transitions** (for example complete back to planning). The business rules were not written down, so only valid values, permission and an audit entry are enforced. Tell me the rules and they are a small addition.
- **Uploads** are limited by type list, size and company, served as downloads with `nosniff`, but file contents are not scanned for malware.
- **Not verifiable from here:** Render and Netlify account settings (two-factor sign-in), who can reach the database, backups, and the CSV in Excel and LibreOffice themselves (tested by reading the cell text, not by opening the programs).
- Apply migrations 030 and 031 to the Render database, then deploy the API and the site together.

## 6. Final assessment

The server-side boundaries (sign-in, permissions, company separation, input checks) held up under direct attack, and the few real weaknesses were in the website (links, redirect, CSV) and in how strictly input was checked. Those are fixed and covered by tests. The main remaining risk is operational: account security on the hosting services, and keeping dependencies current.
