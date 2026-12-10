export default function billingRoutes(r, { billing }) {
  // The plans anyone may see (the public pricing page): names, prices and limits only
  r.get("/api/plans", { public: true }, () => billing.publicPlans());
  r.get("/api/billing", { perm: "billing:read" }, (c) => billing.overview(c.user));
  r.post("/api/billing/checkout", { perm: "billing:read" }, () => billing.checkout());   // placeholder: 501 until payments exist
}
