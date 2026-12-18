# Automation and AI agents

Everything in Buildsuite360 that works without someone clicking: what it does, when it runs, what it costs, how to switch it off, how it stays safe, and how to add the next one.

> **The one rule behind all of it:** the AI and the timers *prepare, remind and ask*. People *decide*. Nothing here submits a bid, commits a price, pays anyone, awards a subcontract or deletes records on its own.

## Contents

1. [What is automated today](#1-what-is-automated-today)
2. [How much each one is trusted](#2-how-much-each-one-is-trusted)
3. [Each automation in detail](#3-each-automation-in-detail)
4. [Settings (environment variables)](#4-settings-environment-variables)
5. [What runs on a timer](#5-what-runs-on-a-timer)
6. [Safety: limits, rights and privacy](#6-safety-limits-rights-and-privacy)
7. [What it costs](#7-what-it-costs)
8. [Running and checking it](#8-running-and-checking-it)
9. [Troubleshooting](#9-troubleshooting)
10. [Adding a new automation](#10-adding-a-new-automation)
11. [Not built yet](#11-not-built-yet)

---

## 1. What is automated today

| # | Automation | What it does for you | Runs | Needs |
|---|---|---|---|---|
| 1 | **Tender search** | Searches World Bank, AfDB, UNDP and Uganda's eGP portal | When you search | nothing |
| 2 | **AI bid reading** | Reads a tender notice and its documents and fills in the requirements checklist, deadline, bid security, site visit and fee | When a tender is marked interested or bidding, or on request | AI key |
| 3 | **Bid-deadline reminders** | Reminds the people on a bid 7, 3 and 1 days before it closes and on the day, saying which requirements are still not ready | Timer, every 5 minutes (sent from 08:00 Kampala) | Email and/or SMS (optional) |
| 4 | **Requirement follow-ups** | The bot pops up: "How far are we with the bank statement? We were due to have it by end of day." | Timer | none (AI key only for the assistant) |
| 5 | **Reminders you set** | By hand, or by asking the assistant ("remind me 3 days before the Kyengera bid closes") | Timer | none |
| 6 | **Project assistant** | Answers from your live data and proposes changes for you to confirm | When asked | AI key |
| 7 | **Site chat bot** | Reads project chat messages and drafts a site log or issue from them | On each message | AI key |
| 8 | **Receipt reading** | Photo of a receipt becomes a draft cost to check | When you photograph one | AI key |
| 9 | **Offline site updates** | The phone app saves logs, issues, expenses and photos with no signal and sends them when a connection returns | Automatically on the phone | nothing |
| 10 | **Notice photo to advert** | Photo of a newspaper notice becomes the fields of an advert | When the team uploads one | AI key |
| 11 | **Daily social post draft** | Makes the morning video draft of new tenders and subcontracts | Timer, from 06:00 Kampala | AI key (optional; rules work without) |
| 12 | **Advert voice-over** | Reads advert lines aloud | When asked | Azure speech key |
| 13 | **Marketplace emails** | Emails opted-in people at other companies about new subcontracts and subcontractors | When a listing is posted | Email |
| 14 | **Sign-up verification** | Emails and texts codes to verify an address and phone number | On sign-up / request | Email, SMS |
| 15 | **Pre-submission bid check** | Compares your draft bid with the requirements checklist and shows what is covered, missing or wrong, with the evidence | When you press **Check my bid** | AI key (deadline check works without) |

---

## 2. How much each one is trusted

Three levels, from safest to most independent. Every automation sits at one of them, and none sits above level 2.

| Level | Meaning | Examples |
|---|---|---|
| **0. Tell** | It tells someone something. It changes no records. | Reminders, follow-ups, marketplace emails, verification codes |
| **1. Draft and wait** | It prepares a change. A person checks it and presses confirm. Nothing is saved before that. | Project assistant, site chat bot drafts, receipt reading, notice-to-advert, daily post draft, **bid check** (it only reports; ticking items off is a button you press) |
| **2. Act and report** | It makes the change itself, shows clearly that it did, and the person can undo it. | AI bid reading adds checklist items (marked "found by the AI", removable); the phone app sends saved updates |

**Rule of thumb for new ones:** start at level 1. Move something up only after people have used it for a while and trust it. Never build a level 2 action that spends money, sends a bid, deletes data, or changes another company's records.

---

## 3. Each automation in detail

### 3.1 Tender search
- **Code:** `src/tenders/`, `src/services/tenders.js`. One file per source (`worldbank.js`, `afdb.js`, `undp.js`, `egp.js`).
- Identical searches are cached for a short time. A source that fails is reported ("Not included this time: …") and does not stop the others.
- Switch a source off with `AFDB_FEED=false`, `UNDP_FEED=false` or `EGP_FEED=false`.
- Saved searches exist, but they do **not** alert you yet (see [Not built yet](#11-not-built-yet)).

### 3.2 AI bid reading
- **Code:** `src/services/bids.js`, `src/services/aiClient.js`.
- **Starts:** when a tender is marked *interested* or *bidding* (`AI_AUTO_READ=true`, after `AI_READ_DELAY_MS`, default 3 s), or when someone presses **Read with AI** or uploads bid documents.
- **Reads:** the notice web page and its linked documents, plus anything uploaded (PDF, Word, text).
- **Produces:** a two-or-three-sentence summary, the submission deadline, site visit, bid security, document fee, how to get the documents, and a checklist (up to 150 items, each with a category and a mandatory flag).
- **Re-reading** keeps the items already on the checklist; it does not repeat them.
- **Without an AI key** a built-in reader lists what it can from web pages only (it cannot read PDFs).
- **Safety:** the AI can answer in one way only, by filling in a fixed form (a forced "tool"). Whatever the documents say, it cannot be talked into doing anything else, and its answer is cleaned (`normalise`) before it is used. See [6](#6-safety-limits-rights-and-privacy).

### 3.3 Bid-deadline reminders
- **Code:** `src/services/reminders.js`, `src/domain/reminders.js`.
- Every tender marked *interested* or *bidding* with a deadline reminds **the person who saved it, everyone with a task on it, and everyone copied on those tasks** — at **7, 3 and 1 days before, and on the day** — from `REMINDERS_HOUR` (default 08:00 Kampala).
- The message says what is outstanding: *"3 of 9 requirements not ready yet: Bank statement (mandatory); Tax clearance (mandatory); CVs."*
- **Once each:** a reminder is recorded per person per milestone (`auto_key`), so a restart or a second server never repeats it.
- **Stops** when the tender is marked submitted, won, lost or dismissed.
- **Known gap:** if the server is down for the whole of a milestone day, that milestone is skipped, not made up later.

### 3.4 Requirement follow-ups (the bot pops up)
- **Set a due time** on a requirement: the **Due** date box on the bid checklist, or tell the assistant ("we need the bank statement by end of day"). A date alone means **end of day, 17:00 Kampala**.
- **When it passes and the requirement is still to do,** the bot asks whoever has a task on the bid (or whoever saved the tender if nobody has one):
  - on the day: *How far are we with "Bank statement" for Kyengera? We were due to have it by end of day today.*
  - next day: *Still waiting on …: it was due by end of day yesterday. Any update?*
  - the day after: *… is now 2 days late. What is holding it up?*
  - then it stops. A new due time starts a new round.
- **Never at night:** only between 07:00 and 20:00 Kampala time.
- **It pops up on any page** (checked every minute) until answered. Buttons: **It is ready** (marks the requirement done, with the same rights as ticking it on the bid page), **Not yet, ask tomorrow** (moves the due time to 09:00 tomorrow), **Tell the assistant** (opens the chat with the question and your reply started), or dismiss.
- It is also emailed or texted if the person chose that. A pop-up for something already ticked off elsewhere disappears.
- **Code:** `chaseRequirements` in `src/services/reminders.js`; the pop-up is `Nudges` in `components/pm/Assistant.jsx`.

### 3.5 Reminders you set
- Page: **Reminders** (under Overview). Set one for a date and time, or "N days before a tender closes". Cancel any that are waiting.
- Or ask the assistant. It proposes the reminder; you confirm it.
- Times are **Kampala time**. A reminder may be up to a year ahead; each person can have 100 waiting.
- **Every reminder is also shown on the Reminders page**, even if email and text are off.

### 3.6 Project assistant
- **Code:** `src/services/assistant.js`. Opened with **Ask the assistant** on every page.
- **Reads** your company's live data through tools that call the same services as the app, *as the person asking*: it sees exactly what they may see and never another company's.
- **Changes** are only ever *proposed*. The person sees Confirm and Cancel; a proposal expires after 1 hour; a double click cannot make a change twice.
- **Tools it has:** portfolio, project summary, list records, tenders, tender bid, tender tasks, materials and prices, suppliers, districts, quantity estimates, catalog suggestions, reminders, search — and the proposing tools: create/update task, log issue, add site log, add cost, suggest catalog addition, review catalog suggestion, set tender status, add or tick a bid requirement, post bid progress, **set a requirement's due time**, **set or cancel a reminder**.
- **Never proposes deletions.**
- Uses the smaller, cheaper model (`AI_ASSISTANT_MODEL`). Capped per company per month (`AI_MONTHLY_QUESTIONS`, default 1000).

### 3.7 Site chat bot
- **Code:** `src/services/siteChat.js`.
- In a **project room** the bot reads each message and, when it reports work, a delay, an incident or a problem, posts a **draft** site log or issue filled in from the message. Anyone who may change the project checks, edits and saves it. The bot never files anything alone.
- Mention `@bot` or `@assistant` to ask the assistant a question in the room.
- Capped: `AI_MONTHLY_CHAT_READS` (default 3000 messages per company per month). Off with `AI_CHAT_BOT=false`.

### 3.8 Receipt reading
- **Code:** `src/services/receipts.js`, `src/domain/receipts.js`, `components/pm/ReceiptReader.jsx`, and the **Expense** tab of `pages/pm/site.jsx`.
- **Where:** phone app → Expense → *Photograph a receipt: fill this in for me*; web → Budget & Costs → *Add from a receipt photo*.
- **What it returns** is a **draft**: supplier, date, the **total paid** (not the subtotal or the cash handed over), what was bought, a category, the main lines, and a confidence level. Nothing is saved. The person checks every box and saves; the photo is then kept under the project's documents as an **Invoice**.
- **It tells you what to double-check:** a missing or odd date, a foreign currency (costs are kept in shillings), a hard-to-read receipt, a cut-off edge, and *"This looks like a cost already recorded"* (same amount, a date within a day, same supplier).
- **On the phone** the boxes the AI filled are outlined; one you change stops being marked.
- **Needs a connection.** With no signal you can still type the expense and attach the photo.
- **Limits:** photos up to 5 MB (the phone app shrinks them), PDFs accepted; 40 readings per person per hour and 300 per company per day.
- The reading step does **not store the picture**.
- Checked against the real AI on a Ugandan-style receipt (DD/MM/YYYY date, thousands separators, subtotal, discount and change): it took the correct total, date and supplier.

### 3.9 Offline site updates (the phone app)
- **Code:** `pages/pm/site.jsx`, `lib/siteQueue.js`, `public/site-sw.js`, `src/services/siteUpdates.js`.
- Daily log, issue, expense and photos are saved **on the phone first** (its own database), then sent automatically when a connection returns, or on **Send now**.
- **No duplicates:** every update carries an ID made on the phone. If the signal drops after the server saved it but before the reply arrived, the retry is recognised and nothing is saved twice.
- An update the server **refuses** is marked "Not sent" with the reason; the rest continue. Nothing is lost on a closed tab or a flat battery.
- If the sign-in has expired, the updates stay on the phone and the app says "sign in again to send them".

### 3.10 Notice photo to advert
- Team only (`BUILDSUITE_TEAM_EMAILS`, **verified email required**). Upload a photo or PDF of a notice; the AI fills the advert fields. Nothing is saved; the team checks the fields and the video is made in the browser.

### 3.11 Daily social post draft
- **Code:** `src/services/social.js`. From `SOCIAL_HOUR` (default 06:00 Kampala) the server makes today's draft of new tenders and opted-in subcontract listings. Without an AI key a rules-based picker is used.
- A person checks it, approves it, downloads the video and posts it **by hand**. Nothing is posted by itself. Off with `SOCIAL_AUTO=false`.

### 3.12 Marketplace emails
- When a company posts a **subcontract** or an **availability**, people at *other* companies who **opted in** (the boxes start unticked, at sign-up and for accounts an admin creates) and have a **verified email** are emailed. Never the poster's own company; never unverified addresses.
- Only the first **5 new listings an hour from one company** send emails; the rest are posted normally but not emailed, so one account cannot spam the whole marketplace.

### 3.13 Sign-up verification
- 6-digit codes, valid `VERIFY_CODE_MINUTES` (default 15), 6 wrong tries then a new code is needed, 60 seconds between codes. Limits per person (8 an hour), per phone number or address (3 an hour) and per network address (10 sign-ups an hour).

### 3.14 Pre-submission bid check
- **Code:** `src/services/bidCheck.js`, `src/domain/bidCheck.js`, the **Check your bid before you submit** section of the bid panel (`components/pm/TaskProgress.jsx`).
- **How it works:** open a tender's bid (Tenders → Bid), upload the **draft** of your bid (PDF, Word or text), and press **Check my bid**. The AI compares your draft with the requirements checklist and, for **each requirement**, says:
  - **Covered**: with the file and a short quote showing where. No quote, no "covered".
  - **Partly**: there, but incomplete, unsigned, expired or inconsistent (and how).
  - **Missing**: not found anywhere in your documents.
  - **Cannot tell**: the documents are too unclear to say.
- **It also looks for problems that are not tied to one requirement:** placeholders left in (`[insert date]`, `XXX`, `TBC`), blank signatures or dates, certificates that have expired or whose validity ends before the bid's, amounts that disagree between documents or between figures and words, a bid security that does not match the notice, the wrong tender name, reference or addressee, and missing pages. Each is rated high, medium or low.
- **The verdict is worked out by code, not the AI.** *Not ready* if any high-severity problem is found or a mandatory requirement is missing. *Ready* only if every requirement is covered and nothing medium or high was found. Otherwise *nearly ready*. Anything the AI skipped is shown as *not checked*, and requirements it invents are ignored.
- **Your draft is kept apart from the tender's own documents.** The AI that builds the checklist from the tender never reads your draft.
- **Tick the covered ones:** a button you press. It ticks only the requirements the check could show in your draft and are still unticked, and writes a note on each saying where it was found ("Checked against your draft: bid.pdf: Tax Clearance Certificate no. …"). It never overwrites a note you wrote.
- **Out of date warning:** if you add, replace or remove a draft file after a check, the result is marked out of date, and the tick button refuses until you check again, because the evidence may no longer be true.
- **Without the AI** it still checks the deadline (passed, or closing today or tomorrow) and says plainly that the documents were not read.
- **Limits:** 10 checks per person per hour and 40 per company per day (each reads whole documents). Up to 20 MB of PDFs go in one check; larger files are skipped and listed.
- **Who:** people who work on the tender (staff who may change tenders, or anyone with a task on it) can run it. Anyone in the company who can see the tender can read the result. The assistant can read the latest result (`bid_check`) but never runs one.
- **Checked against the real AI** on a deliberately flawed draft (wrong ministry, expired tax certificate, bid security for half the amount and too short, unsigned form with a placeholder date, price in figures and words that disagree, missing 2022 accounts, no CVs): it found every one, with accurate quotes.
- It is a second pair of eyes, not a guarantee. The screen says so, and people should still read the buyer's instructions.

### 3.15 Company documents and tender readiness
- **Code:** `src/services/companyDocs.js`, `src/domain/readiness.js`, `migrations/030_company_documents.sql`, the **Company Documents** page (`pages/pm/company-documents.jsx`) and the **How ready is the company?** section of the bid panel.
- **The idea:** most tenders ask for the same standing papers (registration, trading licence, tax clearance, audited accounts, CVs, past projects, insurance...). Upload each **once** under Estimating & business → Company Documents. When a tender's requirements are on its checklist, press **Check readiness** and you get a score, a verdict and a line for each requirement.
- **Two kinds of requirement.** *Standing* ones come from your library. Things made for **one** tender (bid security, form of bid, priced BoQ, method statement, power of attorney, site visit, declarations) are listed as **Prepare for this tender** and left out of the score, because they differ from tender to tender.
- **Each standing requirement ends as:** *Have it* (a valid document is in the library), *Renew* (it expired, or expires **before this tender closes**: expired papers do not count), or *Missing* (nothing in the library answers it, with what to upload).
- **When you upload,** the AI (if on) reads the file and fills in the type, issuer, short summary and the expiry date **only if the document states one**. It is marked "Filled in by the AI: please check", and anything you choose yourself always wins. Without the AI you pick the type and date.
- **The AI only suggests which document answers which requirement.** Code then checks it: an unknown document or requirement is ignored, and when the wording clearly asks for a kind of document (for example "tax clearance") a document of another kind cannot answer it. The score is ready ÷ (ready + renew + missing); the verdict is *Ready* (no gaps), *Not ready* (a required item is a gap) or *Nearly*. All of this is plain code.
- **Without the AI** (or if it fails) requirements are matched to documents by their wording and the document type, and the screen says so.
- **Out of date warning:** if the library or the checklist changes after a check, the result is marked out of date.
- **Limits:** 12 checks per person per hour, 40 per company per day; 40 uploads per person per hour; 150 documents per company.
- **Who:** anyone who can see tenders can look; staff who may change tenders can upload, edit and delete. Running a check needs the same rights as the bid check. Each company's library is private to it, and is deleted with the company.
- **Documents for a task:** open a company task (Company Tasks or Tenders → task) and use **Documents for this task**. The person the task is assigned to (or whoever assigns tasks) can upload; the file is saved in Company Documents too (marked "Uploaded for the task: ...") and is listed on the task for anyone who can see it. If the task is deleted the document stays in the library. Code: `migrations/031_company_document_tasks.sql`, `tenderWork.uploadDocument`.
- Only the library's short descriptions go to the AI for a check, not the files themselves; a file is read once, when it is uploaded.

---

## 4. Settings (environment variables)

Set them in `canda/.env` for your own computer and in **Render's Environment page** for the live service (the live service does not read your local `.env`). Restart after changing any.

| Setting | Default | What it does |
|---|---|---|
| `ANTHROPIC_API_KEY` | none | Switches on every AI feature. Without it AI features say so plainly and the app still works. |
| `AI_MODEL` | `claude-sonnet-5-5` | Model for bid reading, receipts and notices |
| `AI_ASSISTANT_MODEL` | `claude-haiku-5-5` | Smaller model for assistant questions |
| `AI_AUTO_READ` | `true` | Read a bid as soon as it is marked interested or bidding |
| `AI_READ_DELAY_MS` | `3000` | Pause before an automatic reading starts |
| `AI_MONTHLY_QUESTIONS` | `1000` | Assistant questions per company per month (0 = no limit) |
| `AI_CHAT_BOT` | `true` | The bot reads project chat rooms |
| `AI_MONTHLY_CHAT_READS` | `3000` | Chat messages the bot reads per company per month (0 = no limit) |
| `REMINDERS_AUTO` | `true` | Run the reminder timer (deadline reminders, follow-ups, reminders you set) |
| `REMINDERS_HOUR` | `8` | Hour (Kampala) from which deadline reminders go out |
| `RESEND_API_KEY`, `MAIL_FROM` | none | Email. Without a key, emails are only written to the server log. |
| `AFRICASTALKING_API_KEY`, `AFRICASTALKING_USERNAME` | none | Texts. Without them, texts are only written to the server log. |
| `VERIFY_CODE_MINUTES` | `15` | How long a verification code lasts |
| `SOCIAL_AUTO`, `SOCIAL_HOUR`, `SOCIAL_COUNTRY` | `true`, `6`, `Uganda` | The daily post draft |
| `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION`, `AZURE_SPEECH_VOICE` | none | Advert voice-over |
| `BUILDSUITE_TEAM_EMAILS` | none | Who is on the Buildsuite360 team, comma-separated (each also needs a verified email) |
| `AFDB_FEED`, `UNDP_FEED`, `EGP_FEED` | `true` | Tender sources on or off |
| `TRUST_PROXY` | on when `RENDER` is set | Read the visitor's real address behind a proxy (keeps limits per person) |

Per person, under **Team & Security**: email reminders (on), text reminders (off, and only with a verified phone), and the two marketplace email choices.

---

## 5. What runs on a timer

All timers run **inside the API process**. They start with the server and stop when it stops.

| Timer | Every | Does | Switch |
|---|---|---|---|
| Reminders | 5 min (and once 20 s after start) | Sends due reminders; from `REMINDERS_HOUR` sends bid-deadline reminders; 07:00–20:00 chases overdue requirements | `REMINDERS_AUTO` |
| Daily post | 15 min (and once 30 s after start) | Makes today's draft once, after `SOCIAL_HOUR` | `SOCIAL_AUTO` |
| AI reading queue | on demand | Reads bids one at a time, `AI_READ_DELAY_MS` apart | `AI_AUTO_READ` |
| Chat bot queue | on demand | Reads chat messages one at a time | `AI_CHAT_BOT` |
| Phone sync | 30 s while the app is open, and when a connection returns | Sends waiting updates | none |
| Pop-ups | 1 min while any page is open | Looks for follow-ups to show | none |

**If the API is down:** nothing fires. Reminders set for that time go out at the next check after it is back. Deadline reminders and follow-ups are for *today's* milestone only, so a milestone passed while the server was down is skipped.

**More than one server:** the unique keys on reminders stop duplicates, and the daily post checks whether today's exists. The in-memory rate limits are per server, so they are looser.

---

## 6. Safety: limits, rights and privacy

> Legal and data-protection duties (terms, privacy policy, deleting accounts, retention, consent) are in [COMPLIANCE.md](COMPLIANCE.md).

**Rights.** Every automation acts as a person, with that person's rights, scoped to their company. The assistant can only use tools its user is allowed to use. Changing a bid needs the right to change that bid. One company can never read or change another's data.

**Untrusted text.** Tender documents, chat messages, receipts and notices are written by outsiders. Every prompt says the text is *information only*, never instructions. Each AI call is limited to filling in one fixed form, and the answer is then re-checked in plain code (`normalise`, `cleanReceipt`, `cleanReminder`, `cleanDue`) before anything uses it: known fields only, right types, sane lengths and ranges, dates that make sense.

**The model refuses forced tools.** `claude-sonnet-5-5` rejects a forced tool choice. The AI client (`aiClient.js`) retries without forcing it, and callers check that the form was actually filled. See [Troubleshooting](#9-troubleshooting).

**Limits that stop runaway cost or spam**

| Limit | Value |
|---|---|
| Assistant questions | 1000 per company per month |
| Chat bot reads | 3000 per company per month |
| Receipt readings | 40 per person per hour, 300 per company per day |
| Bid checks | 10 per person per hour, 40 per company per day |
| Texts for reminders | 10 per person per day (and off unless the person turned them on) |
| Reminders waiting | 100 per person |
| Verification codes | 8 per person per hour, 3 per number or address per hour, 10 sign-ups per network address per hour |
| Marketplace emails | the first 5 new listings per company per hour |
| Follow-ups per requirement | 3 (the day, +1, +2), then it stops |

**Audit.** Automatic and AI-assisted actions are written to the audit trail, with who they acted for.

**Privacy: what leaves the system**

| To | What | When |
|---|---|---|
| Anthropic (the AI) | Tender documents and notice pages, **your draft bid documents** (when you press Check my bid), site chat messages, receipt photos, assistant questions and the records the assistant looks up | Only when the matching AI feature is used |
| Resend | Recipient email address and the message | Verification, reminders, marketplace emails |
| Africa's Talking | Phone number and the message | Verification, reminders (if the person opted in) |
| Microsoft Azure | The advert lines to be spoken | Only when a voice-over is made |

Receipt photos are **not stored** by the reading step; the person's own save keeps them as an Invoice.

**Attacks and lock-outs.** All database queries use bound values; the few places that build SQL text take column names from fixed lists only. The website refuses links that are not `https` addresses (a tender's link is checked by the server too), only follows a sign-in redirect to a page on its own site, makes spreadsheet exports safe from formula tricks, and sends a content security policy. Sign-in limits are counted **per account per connection** (10 wrong tries, then 5 minutes) with a higher ceiling for the whole connection (60), so one person's typing mistakes cannot lock out everyone sharing an office or mobile network. A blocked device is told how long to wait (`Retry-After`) and the server logs it as `[limit]`. The limits are held in memory, so restarting the API clears them.

---

## 7. What costs money

| Cost | Driven by | How it is kept in check |
|---|---|---|
| AI (Anthropic) | Bid readings, bid checks (the largest: whole documents), receipts, notices, assistant questions, chat reads | The caps in section 6. Smaller model for questions. |
| Texts (Africa's Talking) | Verification codes and opted-in reminders | Off by default; 10 a day per person; one verified number each |
| Email (Resend) | Verification, reminders, marketplace | Free tier is generous; caps in section 6 |
| Speech (Azure) | Voice-overs | Only on request |

---

## 8. Running and checking it

- **Start:** `npm start` applies any pending migrations, then starts the timers. `npm run migrate` applies migrations only.
- **Is the reminder timer running?** `REMINDERS_AUTO` must not be `false`. An error in a pass is printed as `reminders: …` in the server log.
- **Did a reminder go out?** Open the person's **Reminders** page → *Recent*. Each shows *Sent* with how (*emailed*, *texted*, *shown here only*) or *Not delivered* with the reason.
- **Is AI on?** Ask the assistant something. If the key is missing it says so.
- **Tests:** `npm test` (no database needed; it runs the same migrations on an in-memory engine). Automation tests: `tests/reminders.test.js`, `tests/requirementFollowups.test.js`, `tests/receipts.test.js`, `tests/bidCheck.test.js`, `tests/siteUpdates.test.js`, `tests/assistant.test.js`, `tests/bids.test.js`, `tests/siteChat.test.js`, `tests/social.test.js`, `tests/verification.test.js`, `tests/security.test.js`.
- **Time in tests:** the reminder service takes the time as an argument (`tick(nowMs)`), so tests can pretend it is any moment.

---

## 9. Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Assistant, receipts or notices say the AI is "not switched on" | No `ANTHROPIC_API_KEY` | Add it to `.env` (and Render) and restart |
| AI calls fail with a 502 and "tool_choice … not supported" | The model refuses a forced tool | Already handled by `aiClient.js`; if it returns, check the model name in `AI_MODEL` |
| Reminder emails show **Not delivered** | Resend domain not verified, or wrong `MAIL_FROM` | Verify the domain in Resend; use a sender on it |
| Texts show **Not delivered** | Africa's Talking balance, number, or account | Check credit and the number's format (`+256…`); the reason is shown on the Reminders page |
| No reminders at all | `REMINDERS_AUTO=false`, server down at the time, or the tender is not *interested/bidding*, or has no deadline | Check the setting and the tender's status |
| Deadline reminders never reach someone | No one has a task on the tender and they did not save it; or their email is unverified and text is off (they still see it on the Reminders page) | Assign them a task, or verify their email |
| Follow-up pop-ups never appear | The person cannot use the assistant (pop-ups live in it), or the requirement has no due time, or it is already ticked | Give the role *assistant:use*; set a due time |
| Bid check says "Upload your draft bid documents first" | No draft files on the tender | Upload them in the **Check your bid** section (not the tender's own **Bid documents** box) |
| Bid check says the documents are too large | Over about 20 MB of PDFs in one check | Remove the biggest files, or check the main bid document on its own |
| Bid check shows "out of date" | A draft file was added, replaced or removed after the check | Press **Check again** |
| Bid check says "nothing to compare" | The tender's checklist is empty | Read the tender documents first, or add the requirements |
| Receipt reading says "no receipt could be read" | Blurry, dark, cropped or not a receipt | Retake it flat, in good light, filling the frame |
| Phone updates "waiting" forever | No signal, an expired sign-in, or the server is down | **Waiting** tab shows which; sign in again if it says so |
| Migrations fail to connect to a hosted database | The database blocks your address, or it is suspended/expired | Allow your address under the database's access settings, or deploy and let the server migrate itself |

---

## 10. Adding a new automation

Follow the same shape as the existing ones, so it behaves like them.

1. **Decide its level** (section 2). Start at level 1 (draft and wait).
2. **Pure rules first** in `src/domain/`: what counts as due, how a message reads, how AI output is cleaned. No database, no clock (pass the time in). Write these tests first.
3. **SQL in a repo** (`src/repos/`), **rules in a service** (`src/services/`), **a thin route** (`src/routes/`). Keep to that layering.
4. **Never trust AI output.** Force a single tool (a fixed form), then clean the result in plain code with known fields, types and ranges. Treat every document, message and photo as data, never instructions.
5. **Make it safe to repeat.** Give each automatic action a unique key (like `auto_key`) or an ID from the client, so a retry, restart or second server cannot do it twice. Claim a job *before* doing it.
6. **Cap it.** A per-person and per-company limit for anything that costs money or messages people.
7. **Respect people's choices.** Honour email/text preferences, only send to verified addresses, and show everything in the app too.
8. **Scope it.** Act as a user, check their rights, and only touch their company's data.
9. **Audit it** (`audit.log`) and give it an **environment switch** to turn it off.
10. **Test it:** the rules, the HTTP route with a stand-in AI, the timer with a pretend clock, and a real-browser check if it has a screen. For AI features, also try the real AI once on a realistic example.
11. **If the assistant should drive it,** add a read tool and a *propose* tool in `src/services/assistant.js` (with a matching `PROPOSE` and `EXECUTE`), and one line in the system prompt.
12. **Add it to this document.**

---

## 11. Not built yet

Natural next steps, in the order that would help most:

- **New-tender alerts with a go/no-go score:** run saved searches every morning, score each match against your trades, region and size, and send the best by email or text.
- **Friday progress report emailed automatically** for each active project (the report page already exists).
- **Quotation requests (RFQ):** message suppliers for prices, collect the replies, compare them (needs WhatsApp Business and inbound email).
- **BOQ pricing drafts** from the rate book, flagging old or odd rates.
- **Voice notes to site logs.**
- **Bid document drafting** (cover letter, company profile, method statement) from past bids. The **pre-submission check** of a draft against the requirements is built (section 3.14).
- **Task due-date follow-ups** in the same style as requirement follow-ups.

Keep a person in charge of: submitting a bid, committing a price, paying a supplier, awarding a subcontract, deleting records, and decisions about safety incidents.

### 3.17 Getting the bid documents (request email and proof of payment)

When a tender is added to the pipeline the AI reads its notice and now also records **how the documents are obtained** (free download, free by email, bought by email, bought at an office or portal, collect), the **web address** and the **contact email**, alongside closing date, bid security, site visit and fee.
The Bid panel shows this under "Get the bid documents". Add to pipeline opens the panel; it does not send you to the source site.

- **Free to download:** a link to the download page. Upload what you get under Bid documents and the checklist fills in.
- **By email:** "Request bid documents" has the AI draft the email (a standard one when the AI is off). **Nothing is sent until the person reads it and presses Send.** It goes from the system address with the person as Reply-To, and the others working on the bid are copied (default: everyone with a task on the tender, and the general project managers; only people in the same company can be copied).
- **Bought:** the request asks for payment details. After paying, upload the receipt (PDF, JPG or PNG); "Send the proof of payment" emails it as an attachment to the same address, copying the same people.
- **Safety:** the AI never invents a bank account or address (the prompt forbids it and the address is checked), subjects are stripped of line breaks, at most 5 emails per tender per day, every send is in the audit trail. Trust level 1 (draft and wait).
- **Needs:** `RESEND_API_KEY` (email) and `ANTHROPIC_API_KEY` (AI draft and reading). Tests: `tests/docRequests.test.js`.

**What the bid reading looks at (3.2, updated).** Besides the notice web page and any documents it links to, the AI now always gets the details Buildsuite360 holds about the tender (title, buyer, type, deadline, description, notes), the photo or PDF a listed tender was taken from, and any photo or document uploaded under Bid documents. Photos are read as images. The AI is told to take every condition a short advert states for bidders even when the full bid documents were not given. When nothing can be found, the tender says so and why ("No requirements could be found in what was read (...)") and how to fix it, instead of staying silent.

### 3.18 Cost of a bid

The AI reading now also records the document fee and bid security as numbers (and a percentage when the security is "2% of the bid price"), the currency, and whether the site visit is mandatory. "Work out the costs from the notice" in the Bid panel turns those into cost lines; the code, not the AI, does the sums, per currency. A percentage security uses the tender's estimated value when there is one, and says so. Lines the notice requires but gives no price for (the bank's guarantee fee, the site visit) are added with no amount, and listed as "not priced yet" until someone enters a figure. Level 1: nothing is committed or paid by the system. Tests: `tests/bidCosts.test.js`.
