import { isTeam } from "../auth/team.js";
import { effectivePermissions } from "../auth/permissions.js";
import crypto from "node:crypto";
import { HttpError, ValidationError, notFound } from "../errors.js";
import { newId, now } from "../ids.js";
import { hashPassword, sha256, verifyPassword } from "../auth/passwords.js";
import { createLimiter } from "../http/rateLimit.js";
import { signToken, verifyToken } from "../auth/tokens.js";
import { organizationsRepo } from "../repos/organizations.js";
import { usersRepo } from "../repos/users.js";
import { cleanOrgName } from "./organizations.js";
import { cleanAcceptance, needsAcceptance } from "../domain/legal.js";

const EMAIL = /^\S+@\S+\.\S+$/;
const PHONE = /^\+[1-9]\d{7,14}$/;             // with its country code, e.g. +256700000000 (what Africa's Talking expects)
const normEmail = (e) => String(e || "").trim().toLowerCase();
const truthy = (v) => v === true || v === 1;   // for a BOOLEAN column: SQLite and Postgres don't agree on what it reads back as
const verified = (at) => !!at;                 // for a *_verified_at TIMESTAMP column: verified as soon as it is not null
const genCode = () => String(crypto.randomInt(1_000_000)).padStart(6, "0");
const COOLDOWN_MS = 60_000;                    // minimum time between two codes for the same purpose
const MAX_ATTEMPTS = 6;                        // wrong tries before a code must be asked for again

const MAX_PASSWORD = 200;                      // scrypt on a megabyte-long "password" would be a cheap way to tie the server up
const DUMMY_HASH = hashPassword("not-a-real-password");
function checkCredentials(email, password) {
  if (email.length > 200 || !EMAIL.test(email)) throw new ValidationError("enter a valid email");
  if (String(password).length < 8) throw new ValidationError("password must be at least 8 characters");
  if (String(password).length > MAX_PASSWORD) throw new ValidationError(`password must be at most ${MAX_PASSWORD} characters`);
}
function cleanPhone(v) {
  const s = String(v || "").trim().replace(/[\s-]/g, "");
  if (!PHONE.test(s)) throw new ValidationError("enter the phone number with its country code, e.g. +256700000000");
  return s;
}

/**
 * Accounts: sign-up, sign-in, password reset, roles. Knows nothing about HTTP.
 *
 * Every user belongs to exactly one organization (one company's workspace). Signing up always creates a
 * brand-new organization with the signing-up person as its admin -- there is no single "first user of the
 * whole system" any more (that only made sense before this was a multi-tenant product). An existing admin
 * adding a teammate always adds them to their OWN organization; a target user fetched for any admin action
 * (reset code, role change, disable, delete) is checked against the acting admin's organization first, so one
 * company's admin can never see or touch another company's accounts -- see sameOrgOrNotFound below.
 */
export function createAccounts({ db, users, roles, audit, config, secret, limiter, mailer, sms, verifications }) {
  const rightsOf = (u) => effectivePermissions(roles.permissionsOf(u.role), isTeam(u, config));   // team-only rights never reach a company Administrator
  const pub = (u) => ({ id: u.id, email: u.email, name: u.name, role: u.role, role_name: roles.nameOf(u.role), status: u.status, organization_id: u.organization_id, permissions: rightsOf(u),
    platform_team: isTeam(u, config),
    email_verified: verified(u.email_verified_at), phone: u.phone || null, phone_verified: verified(u.phone_verified_at),
    notify_subcontracts: truthy(u.notify_subcontracts), notify_subcontractors: truthy(u.notify_subcontractors),
    remind_email: truthy(u.remind_email), remind_sms: truthy(u.remind_sms),
    legal: { needs_acceptance: needsAcceptance(u, config.legal), accepted_terms_version: u.terms_version || null, accepted_at: u.terms_accepted_at || null,
      current_terms_version: config.legal.termsVersion, current_privacy_version: config.legal.privacyVersion } });
  const checkRole = (role) => { if (!roles.exists(role)) throw new ValidationError(`role must be one of: ${roles.codes().join(", ")}`); };
  const session = (u) => ({ token: signToken({ uid: u.id, tv: u.token_version }, secret, config.tokenHours), user: pub(u) });
  // Two keys: one per account+device (tight, so guessing one account's password is slow) and one per device overall (loose, so an office or mobile network sharing one address isn't locked out because a few people mistyped).
  const IP_CEILING = 60;
  const acctKey = (ip, email) => `auth:${ip}:${String(email || "").toLowerCase().slice(0, 120)}`;
  const throttle = (ip, email) => {
    const k = email === undefined ? `auth:${ip}` : acctKey(ip, email);
    if (limiter.blocked(k) || limiter.blocked(`authip:${ip}`, IP_CEILING)) {
      const wait = Math.max(limiter.retryAfter(k), limiter.blocked(`authip:${ip}`, IP_CEILING) ? limiter.retryAfter(`authip:${ip}`) : 1);
      console.warn(`[limit] sign-in attempts blocked for ${ip} for ${wait}s`);
      throw new HttpError(429, `too many attempts, try again in ${Math.ceil(wait / 60)} minute(s)`, wait);
    }
  };
  const strike = (ip, email) => { limiter.strike(email === undefined ? `auth:${ip}` : acctKey(ip, email)); limiter.strike(`authip:${ip}`); };
  const create = (email, name, role, password, organizationId) => users.create({ id: newId(), email, name: String(name || "").trim() || email, role, passwordHash: hashPassword(password), organizationId, created: now() });
  const lastAdminGuard = async (target, what) => {
    if (target.role === "admin" && target.status === "active" && (await users.countActiveAdmins(target.organization_id)) <= 1) throw new ValidationError(`you cannot ${what} the only admin`);
  };
  // Fetches a user by id and refuses (as if it does not exist) anyone outside the acting admin's own company.
  // 404 rather than 403 on purpose: an admin should not be able to tell that an id belongs to another tenant at all.
  const sameOrgOrNotFound = (admin, target) => { if (!target || target.organization_id !== admin.organization_id) throw notFound("user not found"); return target; };

  // ---- email and phone verification: a 6-digit code, good for config.verifyMinutes, one at a time per person and purpose ----
  // Codes are stored as a keyed hash (the server secret, the person and the purpose go in), so a copy of the database alone
  // cannot be used to work out a 6-digit code, and a code for one person or purpose is useless for another.
  const hashCode = (kind, userId, code) => crypto.createHmac("sha256", secret).update(`${kind}:${userId}:${code}`).digest("hex");
  const sameHash = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
  // Every code costs money or fills an inbox, and goes to an address someone else may own: cap how many one person, one
  // number and one network address can cause per hour, on top of the 60-second wait between two codes.
  const perPerson = createLimiter({ max: 8, windowMs: 3_600_000 }), perTarget = createLimiter({ max: 3, windowMs: 3_600_000 }), signups = createLimiter({ max: 10, windowMs: 3_600_000 });
  const mayCode = (userId, target) => {
    if (perPerson.blocked(`p:${userId}`) || perTarget.blocked(`t:${target}`)) throw new HttpError(429, "too many codes have been requested; try again in an hour");
    perPerson.strike(`p:${userId}`); perTarget.strike(`t:${target}`);
  };
  async function issueCode(kind, userId, target) {
    mayCode(userId, target);
    const code = genCode();
    await verifications.replace(userId, kind, { target, codeHash: hashCode(kind, userId, code), sentAt: now(), expires: new Date(Date.now() + config.verifyMinutes * 60_000).toISOString() });
    return code;
  }
  const sendEmailCode = (u) => issueCode("email", u.id, u.email)
    .then((code) => mailer.send({ to: u.email, subject: "Verify your email for Buildsuite360",
      text: `Hi${u.name ? ` ${String(u.name).replace(/\s+/g, " ").slice(0, 80)}` : ""},\n\nYour verification code is ${code}. It expires in ${config.verifyMinutes} minutes.\n\nEnter it under Team & Security in Buildsuite360 to confirm this is your email address.\n\nIf you did not sign up for Buildsuite360, you can ignore this message.` }));
  const sendPhoneCode = (u, phone) => issueCode("phone", u.id, phone)
    .then((code) => sms.send({ to: phone, message: `Buildsuite360: your verification code is ${code}. It expires in ${config.verifyMinutes} minutes.` }));
  /** Refuses a second code too soon after the last one for this purpose. */
  async function checkCooldown(userId, kind) {
    const row = await verifications.get(userId, kind);
    if (row && Date.parse(row.sent_at) + COOLDOWN_MS > Date.now()) throw new HttpError(429, "please wait a minute before asking for another code");
  }
  /** Checks a typed code against the stored one; throws with a clear reason, and counts a wrong try toward the limit. */
  async function checkCode(userId, kind, target, code) {
    const row = await verifications.get(userId, kind);
    if (!row || row.target !== target) throw new ValidationError("ask for a new code first");
    if (row.expires < now()) throw new ValidationError("that code has expired; ask for a new one");
    if (row.attempts >= MAX_ATTEMPTS) throw new HttpError(429, "too many wrong tries; ask for a new code");
    if (!sameHash(hashCode(kind, userId, String(code || "").trim()), row.code_hash)) { await verifications.bumpAttempts(userId, kind); throw new ValidationError("that code is wrong"); }
    await verifications.clear(userId, kind);
  }

  return {
    pub,

    /** Signs this person out everywhere (every device and browser): all tokens issued so far stop working. */
    async logoutAll(actor) {
      await users.revokeSessions(actor.id);
      await audit.log(actor, { action: "logout", entity: "users", id: actor.id, summary: "signed out of every device" }).catch(() => {});
      return { signedOut: true };
    },

    /** Turns a session token into the signed-in user, or throws 401. */
    async authenticate(header) {
      const m = /^Bearer (.+)$/.exec(header || "");
      const p = m && verifyToken(m[1], secret);
      const u = p && (await users.byId(p.uid));
      if (!u || u.status !== "active" || p.tv !== u.token_version) throw new HttpError(401, "please sign in");
      await roles.fresh();
      return { ...u, permissions: rightsOf(u) };      // the rights travel with the user for this request
    },

    /** Always starts a brand-new company workspace, with this person as its admin. Organization and user are
     *  created in one transaction, so a failure partway through can never leave an organization with nobody
     *  able to sign into it. */
    async register({ email, name, password, organization_name, notify_subcontracts, notify_subcontractors, accept_terms, confirm_age }, ip) {
      throttle(ip);
      if (!config.allowSignup) throw new HttpError(403, "sign-up is closed; ask an admin to create your account");
      email = normEmail(email); checkCredentials(email, password);
      if (config.legal.requireAcceptance) cleanAcceptance({ accept_terms, confirm_age });      // both boxes ticked by the person: nothing is assumed
      const orgName = cleanOrgName(organization_name);
      if (signups.blocked(`ip:${ip}`)) throw new HttpError(429, "too many accounts were created from this connection; try again later");
      if (await users.byEmail(email)) throw new HttpError(409, "that email already has an account");
      signups.strike(`ip:${ip}`);
      // Marketplace emails are opt-in: only what the person actually ticked. (A pre-ticked box is not consent.)
      const notify = { subcontracts: notify_subcontracts === true, subcontractors: notify_subcontractors === true };
      const { org, user: u } = await db.tx(async (t) => {
        const org = await organizationsRepo(t).create({ id: newId(), name: orgName, created: now() });
        let user = await usersRepo(t).create({ id: newId(), email, name: String(name || "").trim() || email, role: "admin", passwordHash: hashPassword(password), organizationId: org.id, created: now() });
        user = await usersRepo(t).setNotify(user.id, notify);                                                       // the table default is "on", so always say what was chosen
        if (config.legal.requireAcceptance) user = await usersRepo(t).acceptLegal(user.id, { termsVersion: config.legal.termsVersion, privacyVersion: config.legal.privacyVersion, at: now(), source: "signup" });
        return { org, user };
      });
      await audit.log(u, { action: "register", entity: "users", id: u.id, summary: `new company "${org.name}", admin ${u.email}` });
      // A verification email never blocks sign-up: if it can't be sent now, the person can still ask again later.
      await sendEmailCode(u).catch((e) => audit.log(u, { action: "update", entity: "users", id: u.id, summary: `could not send the verification email (${e.message})` }));
      return session(u);
    },

    async login({ email, password }, ip) {
      email = normEmail(email);
      throttle(ip, email);
      const u = await users.byEmail(email);
      const pw = String(password || "").slice(0, MAX_PASSWORD);
      // Always do the same slow password check, even for an unknown email, so response time doesn't reveal which emails have accounts.
      const good = verifyPassword(pw, u?.password_hash || DUMMY_HASH);
      if (!u || u.status !== "active" || !good || String(password || "").length > MAX_PASSWORD) {
        strike(ip, email);
        await audit.log({ email }, { action: "login_failed", entity: "users", summary: `failed sign-in for ${email}` });
        throw new HttpError(401, "wrong email or password");
      }
      limiter.clear(acctKey(ip, email));
      // Signing in again within the grace period cancels a deletion the person asked for.
      let cancelled = false;
      if (u.deletion_requested_at) {
        await users.clearDeletion(u.id);
        const orgs = organizationsRepo(db), org = await orgs.byId(u.organization_id);
        if (org?.deletion_requested_at) await orgs.setDeletion(org.id, null);
        cancelled = true;
        await audit.log(u, { action: "update", entity: "users", id: u.id, summary: "signed in again: the account deletion was cancelled" });
      }
      await audit.log(u, { action: "login", entity: "users", id: u.id, summary: "signed in" });
      return cancelled ? { ...session(u), deletion_cancelled: true } : session(u);
    },

    /** Finish a reset with the one-time code an admin gave the user. */
    async resetWithCode({ email, code, password }, ip) {
      throttle(ip);
      email = normEmail(email); checkCredentials(email, password);
      const u = await users.byEmail(email);
      const clean = String(code || "").replace(/[^0-9a-z]/gi, "").toUpperCase();
      const row = u && (await users.findReset(u.id, sha256(clean)));
      if (!row || row.expires < now()) { strike(ip); throw new ValidationError("that code is wrong or has expired"); }
      const fresh = await users.setPassword(u.id, hashPassword(String(password)));
      await users.clearResets(u.id);
      await audit.log(fresh, { action: "password_reset", entity: "users", id: fresh.id, summary: "password reset with a one-time code" });
      return session(fresh);
    },

    async changePassword(user, { current, password }, ip) {
      throttle(ip);
      if (!verifyPassword(String(current || "").slice(0, MAX_PASSWORD), user.password_hash)) { strike(ip); throw new ValidationError("current password is wrong"); }
      checkCredentials(user.email, password);
      const fresh = await users.setPassword(user.id, hashPassword(String(password)));
      await audit.log(fresh, { action: "password_change", entity: "users", id: fresh.id, summary: "changed own password" });
      return session(fresh);                      // every older token (other devices) stops working
    },

    // ---- verifying your own email and phone, and your marketplace notification choices ----
    async resendEmailCode(user) {
      if (verified(user.email_verified_at)) throw new ValidationError("your email is already verified");
      await checkCooldown(user.id, "email");
      await sendEmailCode(user);
      return { sent: true };
    },
    async verifyEmail(user, { code }) {
      if (verified(user.email_verified_at)) return pub(user);
      await checkCode(user.id, "email", user.email, code);
      const u = await users.setEmailVerified(user.id, now());
      await audit.log(u, { action: "update", entity: "users", id: u.id, summary: "verified their email" });
      return pub(u);
    },
    async setPhone(user, { phone }) {
      const clean = cleanPhone(phone);
      await checkCooldown(user.id, "phone");        // changing the number is not a way round the wait between texts
      await users.setPhone(user.id, clean);
      await sendPhoneCode(user, clean);
      await audit.log(user, { action: "update", entity: "users", id: user.id, summary: "added a phone number, pending verification" });
      return { sent: true, phone: clean };
    },
    async resendPhoneCode(user) {
      if (!user.phone) throw new ValidationError("add a phone number first");
      if (verified(user.phone_verified_at)) throw new ValidationError("your phone number is already verified");
      await checkCooldown(user.id, "phone");
      await sendPhoneCode(user, user.phone);
      return { sent: true };
    },
    async verifyPhone(user, { code }) {
      if (verified(user.phone_verified_at)) return pub(user);
      if (!user.phone) throw new ValidationError("add a phone number first");
      await checkCode(user.id, "phone", user.phone, code);
      const u = await users.setPhoneVerified(user.id, now());
      await audit.log(u, { action: "update", entity: "users", id: u.id, summary: "verified their phone number" });
      return pub(u);
    },
    /** Only the choices sent are changed; the rest stay as they were. Texts need a verified phone (they cost money and go to one number). */
    async setNotifications(user, body) {
      const pick = (k, current) => (body[k] === undefined ? truthy(current) : body[k] !== false);
      const subcontracts = pick("notify_subcontracts", user.notify_subcontracts), subcontractors = pick("notify_subcontractors", user.notify_subcontractors);
      let u = await users.setNotify(user.id, { subcontracts, subcontractors });
      if (body.remind_email !== undefined || body.remind_sms !== undefined) {
        const email = pick("remind_email", user.remind_email), text = pick("remind_sms", user.remind_sms);
        if (text && !(user.phone && verified(user.phone_verified_at))) throw new ValidationError("verify your phone number first, then texts can be switched on");
        u = await users.setReminderPrefs(user.id, { email, sms: text });
      }
      await audit.log(u, { action: "update", entity: "users", id: u.id, summary: `notification choices: subcontracts ${subcontracts ? "on" : "off"}, subcontractors ${subcontractors ? "on" : "off"}, reminders by email ${truthy(u.remind_email) ? "on" : "off"}, by text ${truthy(u.remind_sms) ? "on" : "off"}` });
      return pub(u);
    },

    // ---- admin (always scoped to the acting admin's own organization) ----
    async list(admin) { return (await users.list(admin.organization_id)).map((u) => ({ ...u, role_name: roles.nameOf(u.role) })); },
    async createUser(admin, { email, name, password, role }) {
      email = normEmail(email); checkCredentials(email, password);
      checkRole(role);
      if (await users.byEmail(email)) throw new HttpError(409, "that email already has an account");
      const u = await create(email, name, role, String(password), admin.organization_id);
      await audit.log(admin, { action: "create", entity: "users", id: u.id, summary: `${u.email} (${u.role})` });
      await sendEmailCode(u).catch((e) => audit.log(u, { action: "update", entity: "users", id: u.id, summary: `could not send the verification email (${e.message})` }));
      return pub(u);
    },
    async issueResetCode(admin, id) {
      const target = sameOrgOrNotFound(admin, await users.byId(id));
      const raw = crypto.randomBytes(5).toString("hex").toUpperCase(), expires = new Date(Date.now() + config.resetMinutes * 60_000).toISOString();
      await users.replaceReset(id, sha256(raw), expires);
      await audit.log(admin, { action: "reset_code_issued", entity: "users", id, summary: `reset code issued for ${target.email}` });
      return { email: target.email, code: `${raw.slice(0, 5)}-${raw.slice(5)}`, expires };
    },
    async setRole(admin, id, role) {
      const target = sameOrgOrNotFound(admin, await users.byId(id));
      checkRole(role);
      if (role !== "admin") await lastAdminGuard(target, "demote");
      const u = await users.setRole(id, role);
      await audit.log(admin, { action: "update", entity: "users", id, summary: target.email, changes: { role: [target.role, role] } });
      return pub(u);
    },
    async setStatus(admin, id, status) {
      const target = sameOrgOrNotFound(admin, await users.byId(id));
      if (!["active", "disabled"].includes(status)) throw new ValidationError("status must be active or disabled");
      if (status === "disabled") await lastAdminGuard(target, "disable");
      const u = await users.setStatus(id, status);                  // also signs the user out everywhere
      await audit.log(admin, { action: "update", entity: "users", id, summary: target.email, changes: { status: [target.status, status] } });
      return pub(u);
    },
    async remove(admin, id) {
      const target = sameOrgOrNotFound(admin, await users.byId(id));
      if (id === admin.id) throw new ValidationError("you cannot delete your own account");
      await lastAdminGuard(target, "delete");
      await users.remove(id);
      await audit.log(admin, { action: "delete", entity: "users", id, summary: target.email });
    },
  };
}
