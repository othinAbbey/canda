/** What a notice file really is, from its first bytes (never from its name): a photo, a screenshot or a PDF. */
const TYPES = [
  ["image/jpeg", "jpg", (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ["image/png", "png", (b) => b.subarray(0, 4).toString("hex") === "89504e47"],
  ["image/webp", "webp", (b) => b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP"],
  ["application/pdf", "pdf", (b) => b.subarray(0, 5).toString() === "%PDF-"],
];
export const sniffNotice = (bytes) => { const t = bytes?.length ? TYPES.find(([, , test]) => test(bytes)) : null; return t ? { mime: t[0], ext: t[1], image: t[0].startsWith("image/") } : null; };
export const NOTICE_MAX = 8 * 1048576;
