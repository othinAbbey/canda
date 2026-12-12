import { created, file } from "../http/reply.js";
import { publicLegal } from "../domain/legal.js";

export default function accountRoutes(r, { accounts, billing, organizations, privacy }, { config }) {
  // Who runs the service, the current versions of the legal texts, and how long data is kept: public, because the legal pages show it
  r.get("/api/legal", { public: true }, () => publicLegal(config));
  // sign-up and sign-in -- every sign-up creates a brand-new company workspace (see accounts.register)
  r.post("/api/auth/register", { public: true }, async (c) => created(await accounts.register(await c.json(), c.ip)));
  r.post("/api/auth/login", { public: true }, async (c) => accounts.login(await c.json(), c.ip));
  r.post("/api/auth/logout-all", { allowUnaccepted: true }, (c) => accounts.logoutAll(c.user));
  r.post("/api/auth/reset", { public: true }, async (c) => accounts.resetWithCode(await c.json(), c.ip));

  // the signed-in user
  // allowUnaccepted: these still work for someone who has not yet accepted the current Terms: they can see who they are, accept, take their data, or delete it
  r.get("/api/me", { allowUnaccepted: true }, async (c) => ({ ...accounts.pub(c.user), organization: organizations.publicOrg(await organizations.get(c.user.organization_id)), plan: await billing.planOf(c.user) }));
  r.post("/api/me/consent", { allowUnaccepted: true }, async (c) => privacy.accept(c.user, await c.json()));
  r.get("/api/me/export", { allowUnaccepted: true }, async (c) => file({ name: "buildsuite360-my-data.json", type: "application/json", data: Buffer.from(JSON.stringify(await privacy.exportMine(c.user), null, 2)) }));
  r.post("/api/me/delete", { allowUnaccepted: true }, async (c) => privacy.requestDeletion(c.user, await c.json(), c.ip));
  r.post("/api/me/password", {}, async (c) => accounts.changePassword(c.user, await c.json(), c.ip));
  // verifying your own email and phone, and your marketplace notification choices (see accounts.js)
  r.post("/api/me/email/resend", {}, (c) => accounts.resendEmailCode(c.user));
  r.post("/api/me/email/verify", {}, async (c) => accounts.verifyEmail(c.user, await c.json()));
  r.post("/api/me/phone", {}, async (c) => accounts.setPhone(c.user, await c.json()));
  r.post("/api/me/phone/resend", {}, (c) => accounts.resendPhoneCode(c.user));
  r.post("/api/me/phone/verify", {}, async (c) => accounts.verifyPhone(c.user, await c.json()));
  r.patch("/api/me/notifications", {}, async (c) => accounts.setNotifications(c.user, await c.json()));

  // the signed-in user's company: everyone sees its name and logo, admins change them
  r.get("/api/organization", {}, async (c) => organizations.publicOrg(await organizations.get(c.user.organization_id)));
  r.patch("/api/organization", { perm: "users:manage" }, async (c) => organizations.update(c.user, await c.json()));

  // admin: manage accounts within their own organization
  const admin = { perm: "users:manage" };
  r.get("/api/users", admin, (c) => accounts.list(c.user));
  r.post("/api/users", admin, async (c) => created(await accounts.createUser(c.user, await c.json())));
  r.post("/api/users/:id/reset", admin, (c) => accounts.issueResetCode(c.user, c.params.id));
  r.patch("/api/users/:id", admin, async (c) => {
    const b = await c.json(); let out = null;
    if (b.role !== undefined) out = await accounts.setRole(c.user, c.params.id, b.role);
    if (b.status !== undefined) out = await accounts.setStatus(c.user, c.params.id, b.status);
    return out ?? {};
  });
  r.delete("/api/users/:id", admin, async (c) => { await accounts.remove(c.user, c.params.id); return { deleted: true }; });
  r.patch("/api/users/:id/plan", { perm: "billing:manage" }, async (c) => billing.setPlan(c.user, c.params.id, (await c.json()).plan));
}
