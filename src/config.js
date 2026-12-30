import { teamEmails } from "./auth/team.js";
const bool = (v, d) => (v === undefined || v === "" ? d : /^(1|true|yes|on)$/i.test(String(v)));
const num = (v, d) => (v === undefined || v === "" || Number.isNaN(Number(v)) ? d : Number(v));
const list = (v, d) => (v === undefined ? d : String(v).split(",").map((s) => s.trim()).filter(Boolean));

/** Every setting comes from the environment (see .env.example). Nothing else reads process.env. */
export function loadConfig(env = process.env) {
  return {
    databaseUrl: env.DATABASE_URL || "",
    // "true" = always encrypt, "false" = never; unset = encrypt unless the database is on this machine or on
    // Render's private network (internal hostnames like dpg-xxxx-a have no dot). Hosted databases require SSL.
    dbSsl: env.PGSSL === undefined || env.PGSSL === "" ? "auto" : bool(env.PGSSL, false),
    port: num(env.PORT, 8100),
    // Render (and most hosts) only route traffic to a server listening on all interfaces.
    host: env.HOST || (env.RENDER ? "0.0.0.0" : "127.0.0.1"),
    // Behind a host's proxy (Render) every request arrives from the proxy's address: read the visitor's from X-Forwarded-For instead,
    // or one person's failed sign-ins would lock everyone out, and limits per address would mean nothing. Off elsewhere: the header can be forged.
    trustProxy: bool(env.TRUST_PROXY, !!env.RENDER),
    corsOrigins: list(env.CORS_ORIGINS, ["http://localhost:3000","https://buildsuite360.org","https://www.buildsuite360.org"]),
    tokenSecret: env.TOKEN_SECRET || "",
    tokenHours: num(env.TOKEN_HOURS, 12),
    allowSignup: bool(env.ALLOW_SIGNUP, true),
    resetMinutes: num(env.RESET_MINUTES, 60),
    maxUploadMb: num(env.MAX_UPLOAD_MB, 25),
    enforcePlanLimits: bool(env.ENFORCE_PLAN_LIMITS, false),
    boq: { url: (env.BOQ_SERVICE_URL || "http://127.0.0.1:8000").replace(/\/+$/, ""), key: env.BOQ_SERVICE_KEY || "" },
    seed: bool(env.SEED, true),
    // The AI that reads bid documents (Claude). Without a key the built-in reader handles web-page text only.
    ai: {
      apiKey: env.ANTHROPIC_API_KEY || "",
      model: env.AI_MODEL || "claude-sonnet-5-5",
      autoRead: bool(env.AI_AUTO_READ, true),        // start reading when a tender is marked interested
      delayMs: num(env.AI_READ_DELAY_MS, 3000),
      assistantModel: env.AI_ASSISTANT_MODEL || "claude-haiku-5-5",   // everyday questions: the smaller, cheaper model
      monthlyQuestions: num(env.AI_MONTHLY_QUESTIONS, 1000),          // per company per month; 0 = no limit
      chatBot: bool(env.AI_CHAT_BOT, true),                          // the bot reads project chat rooms and drafts site logs / issues
      monthlyChatReads: num(env.AI_MONTHLY_CHAT_READS, 3000),         // chat messages the bot reads per company per month; 0 = no limit
    },
    // Voiceovers for the team's adverts: Microsoft Azure text to speech. Off unless a key and region are set.
    speech: {
      key: (env.AZURE_SPEECH_KEY || "").trim(),
      region: (env.AZURE_SPEECH_REGION || "").trim().toLowerCase().replace(/\s+/g, ""),
      voice: (env.AZURE_SPEECH_VOICE || "en-KE-AsiliaNeural").trim(),        // Asilia: female, Kenyan English
      endpoint: (env.AZURE_SPEECH_ENDPOINT || "").trim(),                    // only to point tests at a stand-in
    },
    // The Buildsuite360 team (adverts and daily social posts): only these sign-in emails, whatever their role.
    teamEmails: teamEmails(env),
    // Reminders: a timer checks every few minutes; bid-deadline reminders (7, 3, 1 days before, and on the day) go out from this hour, Kampala time.
    reminders: { auto: bool(env.REMINDERS_AUTO, true), hour: num(env.REMINDERS_HOUR, 8) },
    // Legal: which version of the Terms and Privacy Policy people must have accepted, who runs the service (shown on the legal pages),
    // and how long a deleted account waits before its data is removed for good. REQUIRE_TERMS_ACCEPTANCE=false switches the gate off (tests only).
    legal: {
      requireAcceptance: bool(env.REQUIRE_TERMS_ACCEPTANCE, true),
      termsVersion: (env.TERMS_VERSION || "2026-12-10").trim(),
      privacyVersion: (env.PRIVACY_VERSION || "2026-12-10").trim(),
      deleteGraceDays: num(env.DELETE_GRACE_DAYS, 14),
      controller: {
        product: (env.LEGAL_PRODUCT || "Buildsuite360").trim(),
        name: (env.LEGAL_NAME || "").trim(),                 // the legal entity that runs the service
        address: (env.LEGAL_ADDRESS || "").trim(),
        email: (env.LEGAL_EMAIL || "").trim(),               // privacy and legal enquiries
        phone: (env.LEGAL_PHONE || "").trim(),
        country: (env.LEGAL_COUNTRY || "Uganda").trim(),
        pdpo_registration: (env.PDPO_REGISTRATION || "").trim(),   // registration with Uganda's Personal Data Protection Office
      },
    },
    // How long some kinds of data are kept (days; 0 = keep). See docs/COMPLIANCE.md.
    retention: { auditDays: num(env.RETENTION_AUDIT_DAYS, 1095), contactDays: num(env.RETENTION_CONTACT_DAYS, 365), analyticsDays: num(env.RETENTION_ANALYTICS_DAYS, 400) },
    // A timer that removes accounts whose deletion period is over, and old data (daily). false = off.
    maintenance: { auto: bool(env.MAINTENANCE_AUTO, true) },
    // Sign-up verification codes (email and phone) expire after this many minutes.
    verifyMinutes: num(env.VERIFY_CODE_MINUTES, 15),
    // Verification emails and subcontracts-marketplace notices, sent through Resend. Without a key they are only logged.
    mail: {
      apiKey: env.RESEND_API_KEY || "",
      from: env.MAIL_FROM || "Buildsuite360 <no-reply@buildsuite360.org>",
      endpoint: (env.RESEND_ENDPOINT || "").trim() || undefined,      // test-only: point at a stand-in server
    },
    // Phone verification texts, sent through Africa's Talking. Without a key and username they are only logged.
    sms: {
      apiKey: env.AFRICASTALKING_API_KEY || "",
      username: env.AFRICASTALKING_USERNAME || "",
      endpoint: (env.AFRICASTALKING_ENDPOINT || "").trim() || undefined,  // test-only: point at a stand-in server
    },
    social: {
      auto: bool(env.SOCIAL_AUTO, true),            // make a draft each morning
      hour: num(env.SOCIAL_HOUR, 6),                 // from this hour, Kampala time (UTC+3)
      country: (env.SOCIAL_COUNTRY || "Uganda").trim(),
    },
    // Our own analytics: feature-use counts and crash reports, kept on our server only (see services/analytics.js). false = off.
    analytics: { usage: bool(env.USAGE_ANALYTICS, true), errors: bool(env.ERROR_REPORTS, true), maxErrorGroups: num(env.ERROR_GROUPS_MAX, 300) },
    // Sending advert videos to the team's TikTok inbox as drafts (TikTok Content Posting API). Off until all three secrets are set.
    // The secrets stay on the server: the browser only ever asks the server to connect, send or disconnect.
    tiktok: {
      clientKey: (env.TIKTOK_CLIENT_KEY || "").trim(),
      clientSecret: (env.TIKTOK_CLIENT_SECRET || "").trim(),
      tokenKey: (env.TIKTOK_TOKEN_KEY || "").trim(),                       // at least 32 random characters: encrypts the stored TikTok tokens
      redirectUri: (env.TIKTOK_REDIRECT_URI || "https://api.buildsuite360.org/api/social/tiktok/callback").trim(),   // must match the one registered with TikTok
      returnUrl: (env.TIKTOK_RETURN_URL || "https://buildsuite360.org/pm/social").trim(),                            // where the browser goes after signing in to TikTok
      apiBase: (env.TIKTOK_API_BASE || "https://open.tiktokapis.com").trim().replace(/\/+$/, ""),                      // only to point tests at a stand-in
      maxUploadMb: num(env.TIKTOK_MAX_UPLOAD_MB, 80),
      dailyLimit: num(env.TIKTOK_DAILY_LIMIT, 20),                          // videos sent per day, all team members together
    },
    // Tender feeds, all on by default (set to false to switch one off). The *_URL settings only move a feed's address.
    tenderFeeds: {
      afdb: bool(env.AFDB_FEED, true),
      afdbUrl: (env.AFDB_FEED_URL || "").trim() || undefined,
      undp: bool(env.UNDP_FEED, true),
      undpBase: (env.UNDP_FEEDS_URL || "").trim() || undefined,
      egp: bool(env.EGP_FEED, true),                // Uganda's eGP portal (egpuganda.go.ug), read from its public pages
      egpBase: (env.EGP_URL || "").trim() || undefined,
    },
  };
}
