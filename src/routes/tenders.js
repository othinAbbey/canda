import { created, file } from "../http/reply.js";

export default function tenderRoutes(r, { tenders, tenderWork, bids, bidCheck, docRequests, bidCosts }) {
  // The pipeline and saved searches are ordinary resources (routes/resources.js). These are the extras.
  // Registered BEFORE the generic routes so "/api/tenders/search" is not read as a tender id.
  const read = { perm: "tenders:read" }, assign = { perm: "tenders:assign" };
  r.get("/api/tenders/sources", read, () => tenders.sources());
  r.get("/api/tenders/search", read, (c) => tenders.search(c.user, c.query));
  // Tenders the Buildsuite360 team lists for every company (the service checks the team). Before the generic /api/tenders/:id routes.
  r.get("/api/tenders/listed", {}, (c) => tenders.listed(c.user));
  r.post("/api/tenders/listed", {}, async (c) => created(await tenders.list(c.user, await c.json())));
  r.post("/api/tenders/listed/:id/notice", {}, async (c) => created(await tenders.attachNotice(c.user, c.params.id, { name: c.query.name, bytes: await c.raw(tenders.noticeMax) })));
  r.delete("/api/tenders/listed/:id", {}, (c) => tenders.unlist(c.user, c.params.id));
  r.get("/api/tenders/summary", read, (c) => tenderWork.summary(c.user));
  r.get("/api/team", read, (c) => tenderWork.team(c.user, c.query));

  r.post("/api/tenders/:id/tasks", assign, async (c) => created(await tenderWork.assign(c.user, c.params.id, await c.json())));
  r.get("/api/tender_tasks", read, (c) => tenderWork.list(c.user, { mine: c.query.mine === "1", tender: c.query.tender, status: c.query.status }));
  r.patch("/api/tender_tasks/:id", read, async (c) => tenderWork.update(c.user, c.params.id, await c.json()));
  // Progress: the checklist of requirements, progress notes and the bid stage. Who may see or change a task is decided in the service.
  r.get("/api/tender_task_stages", read, () => tenderWork.stages());
  r.get("/api/tender_tasks/:id", read, (c) => tenderWork.detail(c.user, c.params.id));
  // Documents uploaded for a task are also kept under Company Documents.
  r.get("/api/tender_tasks/:id/documents", read, (c) => tenderWork.documents(c.user, c.params.id));
  r.post("/api/tender_tasks/:id/documents", read, async (c) => created(await tenderWork.uploadDocument(c.user, c.params.id, { name: c.query.name, kind: c.query.kind, expires: c.query.expires, note: c.query.note, bytes: await c.raw(tenderWork.maxBytes) })));
  r.get("/api/tender_tasks/:id/documents/:doc/download", read, async (c) => { const f = await tenderWork.downloadDocument(c.user, c.params.id, c.params.doc); return file({ name: f.name, type: f.mime || "application/octet-stream", data: Buffer.from(f.data) }); });
  r.post("/api/tender_tasks/:id/requirements", read, async (c) => created(await tenderWork.addRequirements(c.user, c.params.id, await c.json())));
  r.post("/api/tender_tasks/:id/read_requirements", read, async (c) => tenderWork.readRequirements(c.user, c.params.id, await c.json()));
  r.post("/api/tender_tasks/:id/updates", read, async (c) => created(await tenderWork.postUpdate(c.user, c.params.id, await c.json())));
  // The bid behind a tender: AI reading, requirements checklist and bid documents (services/bids.js decides who may change them).
  r.get("/api/tenders/:id/bid", read, (c) => bids.detail(c.user, c.params.id));
  r.post("/api/tenders/:id/ai_read", read, (c) => bids.readNow(c.user, c.params.id));
  r.post("/api/tenders/:id/requirements", read, async (c) => created(await bids.addRequirements(c.user, c.params.id, await c.json())));
  r.post("/api/tenders/:id/read_requirements", read, async (c) => bids.readText(c.user, c.params.id, await c.json()));
  r.post("/api/tenders/:id/documents", read, async (c) => created(await bids.upload(c.user, c.params.id, { name: c.query.name, note: c.query.note, read: c.query.read !== "0", purpose: c.query.purpose === "draft" ? "draft" : "tender", bytes: await c.raw(bids.maxBytes) })));
  // What it costs to submit the bid: document fee, bid security, site visit, printing... (services/bidCosts.js; totals per currency, never mixed)
  r.get("/api/tenders/:id/bid-costs", read, (c) => bidCosts.view(c.user, c.params.id));
  r.post("/api/tenders/:id/bid-costs/suggest", read, (c) => bidCosts.suggest(c.user, c.params.id));
  r.post("/api/tenders/:id/bid-costs", read, async (c) => created(await bidCosts.add(c.user, c.params.id, await c.json())));
  r.patch("/api/bid_costs/:id", read, async (c) => bidCosts.update(c.user, c.params.id, await c.json()));
  r.delete("/api/bid_costs/:id", read, (c) => bidCosts.remove(c.user, c.params.id));
  // Getting the bid documents: what the notice says, an AI draft of the request email, sending it (free: copies the team; bought: then the proof of payment).
  r.get("/api/tenders/:id/doc-request", read, (c) => docRequests.state(c.user, c.params.id));
  r.post("/api/tenders/:id/doc-request/draft", read, async (c) => docRequests.draft(c.user, c.params.id, await c.json().catch(() => ({}))));
  r.post("/api/tenders/:id/doc-request/send", read, async (c) => docRequests.send(c.user, c.params.id, await c.json()));
  r.post("/api/tenders/:id/doc-request/proof", read, async (c) => created(await docRequests.uploadProof(c.user, c.params.id, { name: c.query.name, bytes: await c.raw(docRequests.maxProof) })));
  r.post("/api/tenders/:id/doc-request/proof/send", read, async (c) => docRequests.sendProof(c.user, c.params.id, await c.json().catch(() => ({}))));
  r.get("/api/tenders/:id/doc-request/proof", read, async (c) => { const f = await docRequests.proofFile(c.user, c.params.id); return file({ name: f.name, type: f.mime, data: f.data }); });
  // the pre-submission check: the company's draft bid against the requirements (services/bidCheck.js)
  r.get("/api/tenders/:id/check", read, async (c) => (await bidCheck.latest(c.user, c.params.id)) || { checked: false });   // an explicit answer, not an empty one, when there has been no check
  r.post("/api/tenders/:id/check", read, async (c) => created(await bidCheck.run(c.user, c.params.id)));
  r.post("/api/tenders/:id/check/tick", read, (c) => bidCheck.tickCovered(c.user, c.params.id));
  r.get("/api/tender_documents/:id/download", read, async (c) => { const d = await bids.download(c.user, c.params.id); return file({ name: d.name, type: d.mime || "application/octet-stream", data: Buffer.from(d.data) }); });
  r.delete("/api/tender_documents/:id", read, (c) => bids.removeDocument(c.user, c.params.id));
  r.patch("/api/tender_requirements/:id", read, async (c) => bids.updateRequirement(c.user, c.params.id, await c.json()));
  r.delete("/api/tender_requirements/:id", read, (c) => bids.removeRequirement(c.user, c.params.id));
  // Company Tasks: every task in the company and how far each person has got. Directors and administrators.
  r.get("/api/company_tasks", { perm: "tasks:oversee" }, (c) => tenderWork.company(c.user, c.query));
  r.delete("/api/tender_tasks/:id", assign, async (c) => { await tenderWork.remove(c.user, c.params.id); return { deleted: true }; });
}
