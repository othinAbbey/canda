import http from "node:http";
import { can } from "../auth/permissions.js";
import { DbError, HttpError } from "../errors.js";
import { createServices } from "../services/index.js";
import { Router } from "./router.js";
import { readJson, readRaw } from "./reply.js";
import { registerRoutes } from "../routes/index.js";
import { ensureSecret } from "../auth/secret.js";
import { needsAcceptance } from "../domain/legal.js";

const DB_MESSAGE = { unique: "that already exists", fk: "a linked record (project, material, supplier or location) does not exist", check: "one of the values is not allowed (check status, priority or severity)", notnull: "a required field is missing" };

/** Builds the HTTP server. Pass `services` in tests to stub outside systems (e.g. the BOQ client). */
export async function createApp({ db, config, boqClient, tenderProviders, aiClient, fetcher, services }) {
  const secret = await ensureSecret(db, config);
  const svc = services || createServices({ db, config, secret, boqClient, tenderProviders, aiClient, fetcher });
  await svc.roles.ensureBuiltIns();
  await svc.bids?.resume();
  svc.social?.start();
  svc.reminders?.start();
  svc.maintenance?.start();
  const router = new Router();
  registerRoutes(router, svc, { config, db });

  // With one trusted proxy in front, the LAST X-Forwarded-For entry is the address that proxy saw; earlier ones can be forged by the caller.
  const clientIp = (req) => (config.trustProxy ? String(req.headers["x-forwarded-for"] || "").split(",").pop().trim() : "") || req.socket.remoteAddress;
  const origins = config.corsOrigins;
  const cors = (req) => {
    const o = req.headers.origin;
    if (!o || !(origins.includes("*") || origins.includes(o))) return {};
    return { "Access-Control-Allow-Origin": origins.includes("*") ? "*" : o, Vary: "Origin", "Access-Control-Allow-Headers": "authorization, content-type",
      "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS", "Access-Control-Expose-Headers": "Content-Disposition" };
  };
  const base = { "x-content-type-options": "nosniff", "cache-control": "private, no-store", vary: "Origin", "x-frame-options": "DENY", "content-security-policy": "default-src 'none'; frame-ancestors 'none'", "referrer-policy": "no-referrer", "cross-origin-resource-policy": "cross-origin", "strict-transport-security": "max-age=31536000; includeSubDomains" };
  const json = (req, res, status, body, extra = {}) => { res.writeHead(status, { "content-type": "application/json", ...base, ...cors(req), ...extra }); res.end(JSON.stringify(body)); };

  const server = http.createServer(async (req, res) => {
    const who = { user: null };                                   // for the security log if the request is refused
    let where = null;                                             // the route's pattern, for crash reports (never the real address)
    try {
      if (req.method === "OPTIONS") { res.writeHead(204, { ...base, ...cors(req), "access-control-max-age": "600" }); return res.end(); }   // browsers may remember the answer for 10 minutes
      const url = new URL(req.url, "http://x");
      const { route, params, pathMatched } = router.match(req.method, url.pathname);
      if (!route) throw new HttpError(404, "not found");
      where = route.pattern ?? null;                      // one answer for everything that is not a route: it does not reveal which paths exist

      let user = null;
      if (!route.opts.public) {
        user = await svc.accounts.authenticate(req.headers.authorization);
        who.user = user;
        if (route.opts.perm && !can(user, route.opts.perm)) throw new HttpError(403, "you do not have permission for that");
        // Everyone must have accepted the CURRENT Terms and Privacy Policy (and confirmed being 18+) to use the service, on every way in: the website, the phone app, the API.
        if (!route.opts.allowUnaccepted && needsAcceptance(user, config.legal)) throw new HttpError(403, "please accept the updated Terms of Service and Privacy Policy to continue");
      }
      const out = await route.handler({
        req, user, params, query: Object.fromEntries(url.searchParams), ip: clientIp(req),
        json: () => readJson(req), raw: (limit) => readRaw(req, limit),
      });

      if (user) svc.analytics?.usage(user, `${route.method} ${route.pattern}`);          // a count of feature use; nothing from the request is kept
      if (out?.redirect) {          // only ever to an address the server's own settings name (never one taken from the request)
        res.writeHead(302, { location: out.redirect, ...base });
        return res.end();
      }
      if (out?.file) {
        const f = out.file;
        res.writeHead(200, { "content-type": f.type, "content-length": f.data.length, ...base, ...cors(req),
          "content-disposition": `attachment; filename="${f.name.replace(/[^\x20-\x7e]|["\\]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(f.name)}` });
        return res.end(f.data);
      }
      json(req, res, out?.__status || 200, out?.__status ? out.body : out ?? {});
    } catch (e) {
      if (res.headersSent) return res.destroy();
      if (e instanceof HttpError && (e.status === 401 || e.status === 403)) {
        // A record of refused requests: who, where, from which address. Never the token, password or the query string (they can hold secrets).
        const p = String(req.url || "").split("?")[0].replace(/[^ -~]/g, "?").slice(0, 120);
        console.warn(`[security] ${e.status} ${req.method} ${p} user=${who.user?.email ?? "anonymous"} org=${who.user?.organization_id ?? "-"} ip=${clientIp(req)}`);
      }
      if (e instanceof HttpError) return json(req, res, e.status, { error: e.message }, e.retryAfter ? { "retry-after": String(e.retryAfter) } : {});
      if (e instanceof DbError) return json(req, res, 400, { error: DB_MESSAGE[e.kind] || "invalid data" });
      console.error(e);
      svc.analytics?.serverError(e, where);
      json(req, res, 500, { error: "server error" });
    }
  });
  // Behind a proxy (Render) the default 5s keep-alive closes connections the proxy is still reusing, which shows up as random dropped requests from a device.
  server.keepAliveTimeout = 120_000;
  server.headersTimeout = 125_000;
  return { server, router, services: svc, close: () => new Promise((r) => { svc.social?.stop(); svc.reminders?.stop(); svc.maintenance?.stop(); server.closeAllConnections?.(); server.close(() => r()); }) };
}
