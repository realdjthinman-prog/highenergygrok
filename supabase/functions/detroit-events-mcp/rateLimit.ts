/**
 * Best-effort per-IP in-memory fixed-window rate limiter for the public MCP endpoint.
 * Edge isolates are ephemeral, so this is a lightweight abuse guard (60 req/min/IP by default).
 */
export type RateLimitConfig = { limit: number; windowMs: number };
export type RateLimitResult = { ok: boolean; limit: number; remaining: number; retryAfterSec: number };

const MAX_BUCKETS = 2000;

export function clientIp(req: Request): string {
  const cf = req.headers.get("cf-connecting-ip")?.trim();
  if (cf) return cf;
  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }
  const real = req.headers.get("x-real-ip")?.trim();
  if (real) return real;
  return "unknown";
}

export function createRateLimiter(config: RateLimitConfig = { limit: 60, windowMs: 60_000 }) {
  const buckets = new Map<string, { count: number; resetAt: number }>();

  return function check(ip: string, nowMs: number): RateLimitResult {
    if (buckets.size >= MAX_BUCKETS) {
      for (const [k, b] of buckets) if (b.resetAt <= nowMs) buckets.delete(k);
    }
    const existing = buckets.get(ip);
    if (!existing || existing.resetAt <= nowMs) {
      buckets.set(ip, { count: 1, resetAt: nowMs + config.windowMs });
      return { ok: true, limit: config.limit, remaining: Math.max(0, config.limit - 1), retryAfterSec: 0 };
    }
    if (existing.count >= config.limit) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000));
      return { ok: false, limit: config.limit, remaining: 0, retryAfterSec };
    }
    existing.count += 1;
    return { ok: true, limit: config.limit, remaining: Math.max(0, config.limit - existing.count), retryAfterSec: 0 };
  };
}
