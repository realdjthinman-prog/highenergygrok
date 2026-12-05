// A merged duplicate's old link (/e/<id> or /?focus=<id>) -> the event it was merged into.
// rpc: (fn, args) => Promise<{ data, error }> (supabase.rpc). Fails open: any problem means "same id".
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function resolveEventId(id, rpc) {
  if (!id || !UUID_RE.test(id)) return id
  try {
    const { data, error } = await rpc('resolve_event_id', { p_id: id })
    return !error && typeof data === 'string' && UUID_RE.test(data) ? data : id
  } catch { return id }
}
