import { created } from "../http/reply.js";

/** A person's own reminders (see services/reminders.js). Any signed-in person; everything is scoped to them. */
export default function reminderRoutes(r, { reminders }) {
  r.get("/api/reminders", {}, (c) => reminders.list(c.user));
  r.get("/api/reminders/inbox", {}, (c) => reminders.inbox(c.user));                        // what the bot should pop up with
  r.post("/api/reminders/:id/respond", {}, async (c) => reminders.respond(c.user, c.params.id, await c.json()));
  r.post("/api/reminders", {}, async (c) => created(await reminders.create(c.user, await c.json())));
  r.delete("/api/reminders/:id", {}, async (c) => { await reminders.cancel(c.user, c.params.id); return { cancelled: true }; });
}
