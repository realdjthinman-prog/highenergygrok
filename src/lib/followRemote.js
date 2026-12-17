// user_follows helpers. Shaped to docs/roles-badges/CONTRACT.md (feat/role-gated-create @ 2875d18).
// Never send user_id: it defaults to auth.uid(), and RLS refuses any other value. No follower counts.
export const FOLLOWS_TABLE = 'user_follows'
// genre / occasion / event_type / theme: category follows (categories SQL; lib/categoryFollow.js). In-app only: the follow
// alerts pipeline matches entertainer / venue / promoter targets and never these.
export const FOLLOW_KINDS = ['entertainer', 'venue', 'promoter', 'genre', 'occasion', 'event_type', 'theme']

export const missingFollowsTable = (error) => !!error && (
  error.code === 'PGRST205' || error.code === '42P01'
  || (/user_follows/.test(error.message || '') && /not find|does not exist/i.test(error.message || ''))
)

export const kindOf = (item) => (FOLLOW_KINDS.includes(item?.kind) ? item.kind : 'entertainer')
export const itemKey = (item) => `${kindOf(item)}:${item.key}`

export function rowToItem(row) {
  return {
    kind: row.kind,
    key: row.target_key,
    name: row.target_name,
    ...(row.target_id ? { id: row.target_id } : {}),
    followedAt: row.created_at ? Date.parse(row.created_at) || Date.now() : Date.now(),
  }
}

// Row for upsert. No user_id (the column defaults to auth.uid()).
export function itemToRow(item) {
  const name = String(item?.name || '').trim().slice(0, 200)
  const key = String(item?.key || '')
  if (!name || !/^[a-z0-9]{1,120}$/.test(key)) return null
  const row = { kind: kindOf(item), target_key: key, target_name: name }
  if (item.id) row.target_id = item.id
  return row
}

export const toPush = (local, remote) => {
  const have = new Set((remote || []).map(itemKey))
  return (local || []).filter(i => i?.key && !have.has(itemKey(i)))
}

export async function loadFollows(client) {
  if (!client) return { items: [], error: new Error('no client') }
  const { data, error } = await client.from(FOLLOWS_TABLE).select('kind, target_key, target_name, target_id, created_at')
  if (error) return { items: [], error }
  return { items: (data || []).map(rowToItem), error: null }
}

export async function upsertFollows(client, items) {
  const rows = (items || []).map(itemToRow).filter(Boolean)
  if (!client || !rows.length) return { error: null }
  const { error } = await client.from(FOLLOWS_TABLE).upsert(rows, { onConflict: 'user_id,kind,target_key', ignoreDuplicates: true })
  return { error: error || null }
}

export async function deleteFollow(client, kind, key) {
  if (!client || !key) return { error: null }
  const { error } = await client.from(FOLLOWS_TABLE).delete().eq('kind', kindOf({ kind })).eq('target_key', key)
  return { error: error || null }
}
