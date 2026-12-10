/** In-memory limiter: `strike(key)` records a hit, `blocked(key, max?)` says whether the key is over the limit. One server process only.
 *  Old entries are pruned so the map can't grow forever, and `retryAfter(key)` says how many seconds until the block lifts. */
export function createLimiter({ max = 10, windowMs = 5 * 60_000 } = {}) {
  const hits = new Map();
  let lastSweep = Date.now();
  const sweep = () => {
    const t = Date.now();
    if (t - lastSweep < 60_000) return;
    lastSweep = t;
    for (const [k, h] of hits) if (h.until <= t) hits.delete(k);
  };
  return {
    blocked(key, limit = max) { sweep(); const h = hits.get(key); return !!h && h.until > Date.now() && h.n >= limit; },
    retryAfter(key) { const h = hits.get(key); return h ? Math.max(1, Math.ceil((h.until - Date.now()) / 1000)) : 1; },
    strike(key, weight = 1) { sweep(); const h = hits.get(key), live = h && h.until > Date.now(); hits.set(key, { n: (live ? h.n : 0) + weight, until: Date.now() + windowMs }); },
    clear(key) { hits.delete(key); },
  };
}
