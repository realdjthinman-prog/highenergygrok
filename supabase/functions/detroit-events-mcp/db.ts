/**
 * Tiny read-only PostgREST client (GET only) over SUPABASE_URL + SUPABASE_ANON_KEY.
 * Uses the anon key so Postgres RLS (he_events_read_anon) and column-level grants
 * enforce public-only visibility at the database layer as defense in depth.
 */
export type Query = Record<string, string | number | undefined>;
export type Db = { select: (table: string, query: Query) => Promise<Record<string, unknown>[]> };

/** PostgREST's usual max-rows page; a result this long may be cut off. */
export const PAGE_CAP = 1000;

export class DbError extends Error {
  status: number;
  code: string | null;
  constructor(message: string, status: number, code: string | null) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function createDb(fetchFn: typeof fetch, url: string, anonKey: string, timeoutMs = 10_000): Db {
  const base = url.replace(/\/+$/, "") + "/rest/v1/";
  return {
    async select(table, query) {
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(query)) if (v !== undefined) params.append(k, String(v));
      const res = await fetchFn(base + table + "?" + params.toString(), {
        method: "GET",
        headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}`, Accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        let code: string | null = null;
        let msg = "";
        try {
          const j = await res.json();
          code = typeof j?.code === "string" ? j.code : null;
          msg = typeof j?.message === "string" ? j.message.slice(0, 200) : "";
        } catch { /* not JSON */ }
        throw new DbError(`Database read failed on ${table} (${res.status}${code ? " " + code : ""})${msg ? ": " + msg : ""}`, res.status, code);
      }
      const rows = await res.json();
      return Array.isArray(rows) ? rows : [];
    },
  };
}
