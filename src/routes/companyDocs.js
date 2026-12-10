import { created, file } from "../http/reply.js";

/** The company's document library, and how ready it makes the company for a tender (services/companyDocs.js). */
export default function companyDocRoutes(r, { companyDocs }) {
  const read = { perm: "tenders:read" }, write = { perm: "tenders:write" };
  r.get("/api/company-documents", read, (c) => companyDocs.list(c.user));
  // The file itself is the request body; details go in the query string.
  r.post("/api/company-documents", write, async (c) => created(await companyDocs.upload(c.user, { ...c.query, bytes: await c.raw(companyDocs.maxBytes) })));
  r.patch("/api/company-documents/:id", write, async (c) => companyDocs.update(c.user, c.params.id, await c.json()));
  r.get("/api/company-documents/:id/download", read, async (c) => { const f = await companyDocs.download(c.user, c.params.id); return file({ name: f.name, type: f.mime || "application/octet-stream", data: Buffer.from(f.data) }); });
  r.delete("/api/company-documents/:id", write, async (c) => { await companyDocs.remove(c.user, c.params.id); return { deleted: true }; });
  r.get("/api/tenders/:id/readiness", read, async (c) => (await companyDocs.latest(c.user, c.params.id)) || { checked: false });
  r.post("/api/tenders/:id/readiness", read, async (c) => created(await companyDocs.run(c.user, c.params.id)));
}
