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

## 7. Netlify deployment and response headers review

Measured on the live site (`buildsuite360.org`) and API (`api.buildsuite360.org`) on 12 December 2026, then re-measured on the new build.

### Before

| Area | What was found |
|---|---|
| HTTPS | Enforced: `http://` redirects to `https://` on both; TLS 1.3 only |
| HSTS | Site and API: 1 year with subdomains (added in this review round). Netlify's own error pages send a shorter value without subdomains |
| CSP | Present on the site; `unsafe-inline` for scripts (Next.js inline data). No `object-src`, `base-uri`, `form-action` weaknesses |
| Clickjacking | `frame-ancestors 'none'` and `X-Frame-Options: DENY` |
| nosniff, Referrer-Policy | Present |
| Private pages caching | Signed-in screens `/pm/*` were served `public, max-age=0, must-revalidate` |
| Build file caching | Hashed files in `/_next/static/` were `max-age=0, must-revalidate`: revalidated on every visit (lost the normal one-year caching) |
| API caching | `no-store` but not `private`; no `Vary: Origin` when the origin was not allowed |
| CORS | Only the site's own origin allowed; unknown or `null` origins get nothing; no credentials. Preflight answers had no cache time and no security headers |
| Internal structure | **A crash page leaked internals**: while the site's server function was failing (`styled-jsx` missing), every unknown address returned `Runtime.ImportModuleError … /var/task/node_modules/next/dist/server/require-hook.js …` (file paths and module names). The API answered 405 for a real path with the wrong method, which tells a visitor which paths exist. A badly escaped address (`%E0%A4%A`) caused a 500 |
| Software disclosure | `X-Powered-By` is off on Netlify but was on for `next start`; default Next.js 404 page names the framework |
| Source maps | None published (404) |
| Secrets in bundles | None; the only configured values in browser files are `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_MUSIC_URL` |

### Changes

| File | Change |
|---|---|
| `next.config.js` | `poweredByHeader: false`; `productionBrowserSourceMaps: false`; `Cache-Control: private, no-cache, no-store, max-age=0, must-revalidate` on `/pm/*`; one-year `immutable` on `/_next/static/*`; added `Cross-Origin-Opener-Policy: same-origin`, `X-Permitted-Cross-Domain-Policies: none`; `upgrade-insecure-requests` in the CSP when the API is on https |
| `netlify.toml` (new) | The same one-year `immutable` rule for `/_next/static/*` at the Netlify edge; notes that HTTPS is forced |
| `pages/404.jsx`, `pages/500.jsx` (new) | Our own short error pages that say nothing about how the site is built |
| `src/http/app.js` | API `Cache-Control: private, no-store`, `Vary: Origin` always, `X-Frame-Options: DENY`; preflight answers carry the security headers and `Access-Control-Max-Age: 600`; every unknown path or wrong method is the same `404 not found` (no 405, no `Allow` list) |
| `src/http/router.js` | A badly escaped address is "not found", not a 500 |

### Left as they are, on purpose

- **`ETag`** on the website's files: it is a hash of public content, helps caching, and reveals nothing useful. The API sends no ETag (its answers are never cached).
- **`Server: Netlify`, `x-nf-request-id`** (site) and **`Server: cloudflare`, `x-render-origin-server`, `rndr-id`, `cf-ray`** (API): added by Netlify, Render and Cloudflare in front of the app, not by our code, and they cannot be removed from inside the project. They name the hosting company only; no software version is given. The application itself sends no `Server`, `X-Powered-By` or version headers (tested).
- **`script-src 'unsafe-inline'`**: Next.js puts its page data in an inline script. Removing it needs per-request nonces, which means giving up static pages. The rest of the policy limits what an injected script could do: no `unsafe-eval` in production, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`, and calls only to the site and the API. Links from data are https-only and the CSV and redirect fixes close the usual ways in.
- **Build ID in file names and `__NEXT_DATA__` in the page**: part of how Next.js works. Harmless and not secret.
- **HSTS `preload`** is not set. It is a long-term commitment for every subdomain; add it only when you are sure all of them will always use HTTPS.
- **Music stream**: `NEXT_PUBLIC_MUSIC_URL` defaults to an `http://` radio address. Browsers block it on an https site anyway; use an `https://` stream.

### Verification

- Live API and site headers captured before the change (table above); the local production build re-measured after: no `X-Powered-By`; `/pm/projects` returns `Cache-Control: private, no-cache, no-store…`; `/_next/static/…` returns `public, max-age=31536000, immutable`; unknown address, `/.env`, `/package.json`, `/.next/BUILD_ID`, `/_next/data/…`, `/api/hello` all return 404 from our own page.
- `find .next -name "*.map"` returns 0 files; a scan of `.next/static` for API keys, database URLs, private keys and `TOKEN_SECRET` finds nothing.
- Automated tests (`tests/hardening.test.js`, 395 in all pass): API responses are `private, no-store` with `Vary: Origin`; no `Server`, `X-Powered-By`, `ETag` or `Via` from the app; unknown path and wrong method give the same 404 body; untrusted origins (`evil.example`, `null`, look-alike hosts, another port) get no CORS permission and no credentials header; malformed requests produce no stack traces, paths or database words.
- **Still to verify after the next deploy:** the live site must be redeployed with the `styled-jsx` fix. Until then unknown addresses on Netlify still show the crash text above. After the deploy, check `https://buildsuite360.org/nope` shows our "Page not found" page, `/pm/projects` has the private cache header, and `/_next/static/…` is immutable.
