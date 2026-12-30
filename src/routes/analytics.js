/** Our own analytics (see services/analytics.js). Reading is for the Buildsuite360 team only; reporting a crash is open, small and rate-limited. */
export default function analyticsRoutes(r, { analytics }) {
  r.post("/api/client-errors", { public: true }, async (c) => analytics.clientError(await c.raw(8192), c.ip));
  r.get("/api/analytics/usage", {}, (c) => analytics.report(c.user, c.query));
  r.get("/api/analytics/errors", {}, (c) => analytics.errors(c.user));
  r.delete("/api/analytics/errors/:id", {}, (c) => analytics.clearError(c.user, c.params.id));
}
