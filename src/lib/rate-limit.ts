/**
 * Fixed-window limiter: 60 requests per minute per bot key (Phase 1 spec).
 * In-memory, so the limit applies per server instance; move to a shared store
 * (e.g. Upstash/Redis) if the portal runs on many instances.
 */
const WINDOW_MS = 60_000;
const buckets = new Map<string, { start: number; count: number }>();

export function rateLimit(id: string, limit = 60, now = Date.now()) {
  const b = buckets.get(id);
  if (!b || now - b.start >= WINDOW_MS) {
    buckets.set(id, { start: now, count: 1 });
    if (buckets.size > 5000) for (const [k, v] of buckets) if (now - v.start >= WINDOW_MS) buckets.delete(k);
    return { ok: true, remaining: limit - 1 };
  }
  b.count += 1;
  return { ok: b.count <= limit, remaining: Math.max(0, limit - b.count), retryAfter: Math.ceil((b.start + WINDOW_MS - now) / 1000) };
}
