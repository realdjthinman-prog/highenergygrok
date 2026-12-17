/**
 * A tiny read-only PostgREST client (GET only) over the function's SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY.
 * Same header convention as follow-alerts / flyerCache. No supabase-js, so the function has zero dependencies.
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

/** A table that does not exist (or is not exposed) on this project. */
export const isMissingTable = (e: unknown) =>
  e instanceof DbError && (e.code === "PGRST205" || e.code === "42P01" || e.status === 404);

export function createDb(fetchFn: typeof fetch, url: string, key: string, timeoutMs = 10_000): Db {
  const base = url.replace(/\/+$/, "") + "/rest/v1/";
  return {
    async select(table, query) {
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(query)) if (v !== undefined) params.append(k, String(v));
      const res = await fetchFn(base + table + "?" + params.toString(), {
        method: "GET",
        headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: "application/json" },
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

/** Builds "in.(a,b,c)" for ids we produced ourselves (UUIDs / slugs: no commas or parentheses). */
export const inList = (ids: string[]) => `in.(${ids.join(",")})`;
