import { missingPublicFields } from './publicGate.js'

export const MAX_BATCH_FILES = 20
export const MAX_FILE_BYTES = 15 * 1024 * 1024
export const DJ_FLYER_ACCEPT = 'image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif'
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif'])

export function canAccessDjFlyers(auth) {
  if (!auth?.user) return false
  if (auth.isAdmin) return true
  const a = auth.access
  if (!a) return false
  if (a.can_create || a.can_submit_dj_flyer) return true
  return Array.isArray(a.roles) && a.roles.includes('dj')
}

export function isVerifiedDjOnly(auth) {
  if (!auth?.user || auth.isAdmin) return false
  const a = auth.access
  if (!a || a.can_create) return false
  return Boolean(a.can_submit_dj_flyer) || (Array.isArray(a.roles) && a.roles.includes('dj'))
}

export function validateDjFlyerFiles(files, existingCount = 0) {
  const list = Array.from(files || [])
  const valid = []
  const errors = []
  const remaining = Math.max(0, MAX_BATCH_FILES - existingCount)
  if (list.length > remaining) {
    errors.push(`You can upload up to ${MAX_BATCH_FILES} flyers at a time. Only the first ${remaining} were kept.`)
  }
  for (const f of list.slice(0, remaining)) {
    const type = String(f?.type || '').toLowerCase()
    if (!ALLOWED_TYPES.has(type)) {
      errors.push(`${f?.name || 'File'} is not a supported image (use JPG, PNG, WebP, or HEIC).`)
      continue
    }
    if (!f.size || f.size > MAX_FILE_BYTES) {
      errors.push(`${f?.name || 'File'} must be under 15 MB.`)
      continue
    }
    valid.push(f)
  }
  return { valid, errors }
}

export function itemMissingFields(item) {
  return missingPublicFields({
    title: item?.title,
    event_date: item?.event_date,
    venue: item?.venue,
    venue_address: item?.venue_address,
  })
}

export function defaultItemAction(item) {
  if (item?.action_taken) return item.action_taken
  return item?.duplicate_event_id ? 'link_lineup' : 'create_event'
}

export function canConfirmItem(item, action = defaultItemAction(item)) {
  if (!item || item.status !== 'ready') return false
  if (action === 'skip') return true
  if (action === 'link_lineup') return Boolean(item.duplicate_event_id)
  if (action === 'create_event') return itemMissingFields(item).length === 0
  return false
}

export function summarizeBatch(items = []) {
  const list = Array.isArray(items) ? items : []
  let analyzed = 0
  let ready = 0
  let duplicates = 0
  let missingFields = 0
  let nameNotFound = 0
  let pastCount = 0
  let confirmed = 0
  let skipped = 0
  let failed = 0
  for (const it of list) {
    if (it.status !== 'pending' && it.status !== 'analyzing') analyzed += 1
    if (it.status === 'ready') {
      ready += 1
      if (it.duplicate_event_id) duplicates += 1
      if (itemMissingFields(it).length > 0) missingFields += 1
      if (it.dj_name_found === false) nameNotFound += 1
    }
    if (it.is_past) pastCount += 1
    if (it.status === 'confirmed') confirmed += 1
    if (it.status === 'skipped') skipped += 1
    if (it.status === 'failed') failed += 1
  }
  return {
    total: list.length,
    analyzed,
    ready,
    duplicates,
    missingFields,
    nameNotFound,
    pastCount,
    confirmed,
    skipped,
    failed,
    pendingReview: ready,
  }
}

export function parseBatchIdFromNotification(body) {
  const m = /\[batch:([0-9a-f-]{36})\]/i.exec(String(body || ''))
  return m ? m[1] : null
}

export function cleanNotificationBody(body) {
  return String(body || '').replace(/\s*\[batch:[0-9a-f-]{36}\]/i, '').trim()
}

export function djFlyerErrorText(err) {
  const code = String(err?.code || err?.error || err?.details || '')
  if (code === 'sign_in' || code === 'unauthorized') return 'Sign in to submit flyers.'
  if (code === 'he_cannot_create' || code === 'forbidden') return 'Only verified DJs, promoters, venues, or admins can submit flyers.'
  if (code === 'migration_pending') return 'DJ flyer submissions are waiting on database setup.'
  if (code === 'already_claimed') return 'This event has already been claimed by a promoter or venue.'
  if (code === 'not_claimable') return 'This event is not an unclaimed DJ submission.'
  return String(err?.message || 'Something went wrong. Try again.')
}
