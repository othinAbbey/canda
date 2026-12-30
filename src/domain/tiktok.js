import crypto from "node:crypto";

const MB = 1048576;

/** What a video really is, from its first bytes (never from its name): MP4, MOV or WebM, the formats TikTok takes. */
export function sniffVideo(bytes) {
  if (!bytes || bytes.length < 16) return null;
  if (bytes.subarray(4, 8).toString("latin1") === "ftyp") return bytes.subarray(8, 12).toString("latin1") === "qt  " ? { mime: "video/quicktime", ext: "mov" } : { mime: "video/mp4", ext: "mp4" };
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return { mime: "video/webm", ext: "webm" };
  return null;
}

/**
 * TikTok takes a video in chunks of 5 to 64 MB (the last may be bigger); under 5 MB it must go whole.
 * 10 MB chunks: the last one then holds the remainder, always under 20 MB.
 */
export function planChunks(size) {
  const chunk = size < 10 * MB ? size : 10 * MB;
  const total = Math.max(1, Math.floor(size / chunk));
  return { chunk, total, range: (i) => { const start = i * chunk, end = i === total - 1 ? size - 1 : start + chunk - 1; return { start, end }; } };
}

/** A name safe to show and log: letters, numbers, dots, dashes, spaces; at most 80 characters. */
export const cleanName = (n) => String(n || "video").replace(/[^\w .-]/g, "_").replace(/\.{2,}/g, ".").trim().slice(0, 80) || "video";

/**
 * Where TikTok says to send the video. It comes from TikTok over TLS, but still: only https, to a real host name
 * (never an address, "localhost" or an internal name), so a bad answer could never make the server call an internal service.
 * `apiBase` is allowed as it is, so tests can use a stand-in on this machine.
 */
export function safeUploadUrl(value, apiBase) {
  let u;
  try { u = new URL(String(value)); } catch { return null; }
  if (apiBase) { try { if (u.origin === new URL(apiBase).origin) return u.toString(); } catch { /* fall through */ } }
  const h = u.hostname.toLowerCase();
  if (u.protocol !== "https:" || u.username || u.password) return null;
  if (!h.includes(".") || /^[\d.]+$/.test(h) || h.includes(":") || /(^|\.)(localhost|local|internal|lan|home|corp)$/.test(h)) return null;
  return u.toString();
}

/** TikTok's progress words -> ours. */
export const UPLOAD_STATUS = { PROCESSING_UPLOAD: "processing", PROCESSING_DOWNLOAD: "processing", SEND_TO_USER_INBOX: "in_inbox", PUBLISH_COMPLETE: "published", FAILED: "failed" };

/** The key that locks the stored tokens: any secret of 32 or more characters, stretched to 256 bits. */
const keyOf = (secret) => crypto.createHash("sha256").update(`buildsuite360:tiktok:${secret}`).digest();

/** AES-256-GCM: "v1.iv.tag.data" (base64url). A changed or wrongly keyed value fails to open and gives null. */
export function seal(plain, secret) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", keyOf(secret), iv);
  c.setAAD(Buffer.from("tiktok"));
  const data = Buffer.concat([c.update(String(plain), "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
}
export function unseal(sealed, secret) {
  try {
    const [v, iv, tag, data] = String(sealed).split(".");
    if (v !== "v1" || !iv || !tag || !data) return null;
    const d = crypto.createDecipheriv("aes-256-gcm", keyOf(secret), Buffer.from(iv, "base64url"));
    d.setAAD(Buffer.from("tiktok")); d.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
  } catch { return null; }
}

/** A line of text from TikTok made safe to show: printable characters only, short. */
export const cleanText = (s, max = 100) => String(s ?? "").replace(/[^\x20-\x7e\u00a0-\uffff]/g, "").replace(/\s+/g, " ").trim().slice(0, max);
