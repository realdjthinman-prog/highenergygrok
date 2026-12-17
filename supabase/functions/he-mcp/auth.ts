/**
 * Bearer token check for he-mcp. Fails closed: no HE_MCP_TOKEN (or a short one) means nobody gets in.
 * Both sides are hashed with SHA-256 first, so the comparison is constant-time and does not leak the token length.
 */
export const MIN_TOKEN_LENGTH = 32;

async function sha256(s: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
}

export async function tokenMatches(given: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([sha256(given), sha256(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export type AuthResult = { ok: true } | { ok: false; status: 401 | 503; error: string };

export async function checkAuth(header: string | null, configured: string | undefined): Promise<AuthResult> {
  const expected = (configured ?? "").trim();
  if (expected.length < MIN_TOKEN_LENGTH) {
    return { ok: false, status: 503, error: "he-mcp is not configured (HE_MCP_TOKEN missing or shorter than 32 characters)" };
  }
  const m = /^Bearer\s+(\S+)\s*$/i.exec(header ?? "");
  if (!m) return { ok: false, status: 401, error: "Missing bearer token" };
  if (!(await tokenMatches(m[1], expected))) return { ok: false, status: 401, error: "Invalid bearer token" };
  return { ok: true };
}
