import { HttpError } from "../errors.js";

/**
 * Transactional email (sign-up verification, subcontracts-marketplace notices), sent through Resend's HTTP API.
 * Without RESEND_API_KEY the message is only written to the server log, never sent, so sign-up and the rest of
 * the app keep working in development and in tests.
 */
export function createMailer({ apiKey, from, endpoint = "https://api.resend.com/emails", fetchImpl = globalThis.fetch } = {}) {
  return {
    configured: !!apiKey,
    /** cc, replyTo and attachments ([{ filename, content: Buffer }]) are optional. Replies to a message sent for a person go to that person (replyTo). */
    async send({ to, subject, text, cc, replyTo, attachments }) {
      if (!apiKey) { console.log(`[dev email] to ${to}${cc?.length ? ` cc ${cc.join(", ")}` : ""} -- ${subject}\n${text}${attachments?.length ? `\n[attached: ${attachments.map((a) => a.filename).join(", ")}]` : ""}`); return { id: "dev", dev: true }; }
      let res;
      try {
        res = await fetchImpl(endpoint, { method: "POST", signal: AbortSignal.timeout(20_000),
          headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" }, body: JSON.stringify({ from, to, subject, text, ...(cc?.length ? { cc } : {}), ...(replyTo ? { reply_to: replyTo } : {}),
            ...(attachments?.length ? { attachments: attachments.map((a) => ({ filename: a.filename, content: Buffer.from(a.content).toString("base64") })) } : {}) }) });
      } catch { throw new HttpError(502, "the email service (Resend) did not answer; try again"); }
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new HttpError(502, `the email service (Resend) returned an error${body?.message ? `: ${body.message}` : ` (${res.status})`}`);
      return body;
    },
  };
}
