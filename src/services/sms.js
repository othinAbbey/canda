import { HttpError } from "../errors.js";

/**
 * SMS (phone-number verification codes), sent through Africa's Talking' bulk messaging API.
 * Without AFRICASTALKING_API_KEY the message is only written to the server log, never sent, so sign-up and tests
 * keep working without a live account.
 */
export function createSms({ apiKey, username, senderId, endpoint = "https://api.africastalking.com/version1/messaging", fetchImpl = globalThis.fetch } = {}) {
  return {
    configured: !!(apiKey && username),
    async send({ to, message }) {
      if (!apiKey || !username) { console.log(`[dev sms] to ${to} -- ${message}`); return { dev: true }; }
      const form = new URLSearchParams({ username, to, message, ...(senderId ? { from: senderId } : {}) });
      let res;
      try {
        res = await fetchImpl(endpoint, { method: "POST", signal: AbortSignal.timeout(20_000),
          headers: { apikey: apiKey, "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: form });
      } catch { throw new HttpError(502, "the SMS service (Africa's Talking) did not answer; try again"); }
      const body = await res.json().catch(() => ({}));
      const rec = body?.SMSMessageData?.Recipients?.[0];
      if (!res.ok || (rec && !/^success$/i.test(rec.status || ""))) throw new HttpError(502, `the SMS service (Africa's Talking) could not send the text${rec?.status ? ` (${rec.status})` : ""}`);
      return body;
    },
  };
}
