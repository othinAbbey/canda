import { HttpError } from "../errors.js";

/**
 * SMS (phone-number verification codes), sent through Africa's Talking' bulk messaging API.
 * Without AFRICASTALKING_API_KEY the message is only written to the server log, never sent, so sign-up and tests
 * keep working without a live account.
 */
export function createSms({ apiKey, username, endpoint = "https://api.africastalking.com/version1/messaging", fetchImpl = globalThis.fetch } = {}) {
  return {
    configured: !!(apiKey && username),
    async send({ to, message }) {
      if (!apiKey || !username) { console.log(`[dev sms] to ${to} -- ${message}`); return { dev: true }; }
      const form = new URLSearchParams({ username, to, message });
      let res;
      try {
        res = await fetchImpl(endpoint, { method: "POST", signal: AbortSignal.timeout(20_000),
          headers: { apikey: apiKey, "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: form });
      } catch { throw new HttpError(502, "the SMS service (Africa's Talking) did not answer; try again"); }
      const raw = await res.text().catch(() => "");
      let body = {}; try { body = JSON.parse(raw); } catch { /* plain-text answer: used below */ }
      const rec = body?.SMSMessageData?.Recipients?.[0];
      // Africa's Talking can answer 201 with a failed recipient ("InvalidPhoneNumber", "InsufficientBalance", ...), or with an error as plain text.
      const why = rec && !/^success$/i.test(rec.status || "") ? rec.status || "no status" : !res.ok ? (body?.SMSMessageData?.Message || raw.replace(/\s+/g, " ").trim().slice(0, 120) || `HTTP ${res.status}`) : "";
      if (why || !rec) throw new HttpError(502, `the SMS service (Africa's Talking) could not send the text (${why || body?.SMSMessageData?.Message || "no recipient in its answer"})`);
      return body;
    },
  };
}
