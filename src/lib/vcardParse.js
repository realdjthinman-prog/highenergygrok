// Contact imports for the admin profile-invites page: a zero-dependency vCard (.vcf) reader for iPhone / iCloud exports
// (vCard 2.1, 3.0 and 4.0), a paste / CSV parser, the Android Contact Picker mapping, phone normalisation that matches the
// database (public.he_invite_phone) and de-duplication by phone number. Pure functions, no React, so node tests can load them.

const digitsOf = (s) => String(s ?? '').replace(/\D/g, '')

// Same rules as public.he_invite_phone(text): 10 digits -> +1, 11 starting with 1 -> +1, otherwise 8..15 digits. -> '+1…' or null.
export function invitePhone(input) {
  let d = digitsOf(input)
  if (d.length === 10) d = '1' + d
  if (d.length < 8 || d.length > 15 || d.startsWith('0')) return null
  if (d.startsWith('1') && !(d.length === 11 && /^1[2-9]\d\d[2-9]\d{6}$/.test(d))) return null
  return '+' + d
}

// '+13135550101' -> '+1 (313) 555-0101'
export function prettyPhone(e164) {
  const d = digitsOf(e164)
  if (!d) return String(e164 || '')
  if (d.length === 11 && d.startsWith('1')) return '+1 (' + d.slice(1, 4) + ') ' + d.slice(4, 7) + '-' + d.slice(7)
  return '+' + d
}

// ───────────── decoding helpers ─────────────
const hex = (h) => parseInt(h, 16)

function qpBytes(s) {
  const out = []
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c === '=' && /^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3))) { out.push(hex(s.slice(i + 1, i + 3))); i += 2 }
    else if (c === '=' && (s[i + 1] === '\n' || s[i + 1] === '\r')) { i += s[i + 1] === '\r' && s[i + 2] === '\n' ? 2 : 1 } // soft break
    else out.push(...new TextEncoder().encode(c))
  }
  return new Uint8Array(out)
}

function decodeBytes(bytes, charset) {
  const cs = String(charset || 'utf-8').toLowerCase().replace(/[^a-z0-9]/g, '')
  const label = cs === 'utf8' || cs === '' ? 'utf-8' : cs === 'iso88591' || cs === 'latin1' ? 'windows-1252' : cs
  try { return new TextDecoder(label).decode(bytes) } catch { return new TextDecoder('utf-8').decode(bytes) }
}

// Undo vCard text escaping in one value piece: \n \, \; \\
const unescapeText = (s) => String(s ?? '').replace(/\\(n|N)/g, ' ').replace(/\\([\\,;:])/g, '$1').replace(/\s+/g, ' ').trim()

// Split on an unescaped separator.
function splitUnescaped(s, sep) {
  const out = []; let cur = ''
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && i + 1 < s.length) { cur += s[i] + s[i + 1]; i++; continue }
    if (s[i] === sep) { out.push(cur); cur = ''; continue }
    cur += s[i]
  }
  out.push(cur)
  return out
}

// Find the ':' that ends the property name + parameters (a ':' inside a quoted parameter doesn't count).
function colonAt(line) {
  let q = false
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') q = !q
    else if (line[i] === ':' && !q) return i
  }
  return -1
}

// "item1.TEL;type=CELL;type=VOICE" -> { group: 'item1', name: 'TEL', params: { TYPE: ['CELL', 'VOICE'] } }  (v2.1 bare params: ";CELL" -> TYPE)
function parseHead(head) {
  const parts = []
  let cur = ''; let q = false
  for (const ch of head) {
    if (ch === '"') { q = !q; cur += ch; continue }
    if (ch === ';' && !q) { parts.push(cur); cur = ''; continue }
    cur += ch
  }
  parts.push(cur)
  let name = parts.shift().trim()
  let group = ''
  const dot = name.indexOf('.')
  if (dot > 0) { group = name.slice(0, dot); name = name.slice(dot + 1) }
  const params = {}
  for (const p of parts) {
    if (!p) continue
    const eq = p.indexOf('=')
    let k, v
    if (eq < 0) { k = 'TYPE'; v = p } else { k = p.slice(0, eq); v = p.slice(eq + 1) }
    k = k.trim().toUpperCase()
    const vals = v.split(',').map((x) => x.trim().replace(/^"|"$/g, '')).filter(Boolean)
    params[k] = [...(params[k] || []), ...vals]
  }
  return { group: group.toUpperCase(), name: name.toUpperCase(), params }
}

// Unfold: CRLF/LF/CR followed by a space or tab continues the previous line. Quoted-printable soft breaks ("=" at line end) are joined too.
function unfold(text) {
  const lines = String(text ?? '').replace(/^\uFEFF/, '').split(/\r\n|\n|\r/)
  const out = []
  for (const line of lines) {
    const prev = out.length ? out[out.length - 1] : null
    if (prev !== null && /^[ \t]/.test(line)) { out[out.length - 1] = prev + line.slice(1); continue }
    if (prev !== null && /ENCODING=QUOTED-PRINTABLE/i.test(prev.split(':')[0] || '') && prev.endsWith('=')) { out[out.length - 1] = prev.slice(0, -1) + line; continue }
    out.push(line)
  }
  return out
}

const PREF_TYPES = ['CELL', 'IPHONE', 'MOBILE']
const phoneRank = (types) => {
  const t = types.map((x) => x.toUpperCase())
  if (t.some((x) => PREF_TYPES.includes(x))) return 0
  if (t.includes('FAX') || t.includes('PAGER')) return 3
  if (t.includes('HOME') || t.includes('WORK') || t.includes('MAIN')) return 1
  return 2
}
const labelFor = (types) => {
  const t = types.map((x) => x.toUpperCase()).filter((x) => !['VOICE', 'PREF', 'INTERNET'].includes(x))
  if (!t.length) return ''
  const map = { CELL: 'mobile', IPHONE: 'iPhone', MOBILE: 'mobile', HOME: 'home', WORK: 'work', MAIN: 'main', FAX: 'fax', OTHER: 'other', PAGER: 'pager' }
  return [...new Set(t.map((x) => map[x] || x.toLowerCase()))].join(' ')
}

function nameFromN(value) {
  const p = splitUnescaped(value, ';').map(unescapeText)
  const [family = '', given = '', additional = '', prefix = '', suffix = ''] = p
  return [prefix, given, additional, family, suffix].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
}

// Parse a .vcf file's text. -> { contacts: [{ name, phones: [{ raw, e164, label, types }] }], skippedNoPhone, total }
// phones: valid numbers only, de-duplicated, the CELL / IPHONE / MOBILE one first (the default choice).
export function parseVCards(text) {
  const contacts = []
  let cur = null
  let total = 0
  let skippedNoPhone = 0
  for (const raw of unfold(text)) {
    const line = raw.trim() === '' ? '' : raw.replace(/^[ \t]+/, '')
    if (!line) continue
    if (/^BEGIN:VCARD$/i.test(line.trim())) { cur = { fn: '', n: '', org: '', tels: [], labels: {} }; continue }
    if (/^END:VCARD$/i.test(line.trim())) {
      if (!cur) continue
      total++
      const phones = []
      const seen = new Set()
      cur.tels.forEach((t, idx) => {
        const e164 = invitePhone(t.value)
        if (!e164 || seen.has(e164)) return
        seen.add(e164)
        const label = cur.labels[t.group] || labelFor(t.types)
        const kinds = /mobile|iphone|cell/i.test(label) ? [...t.types, 'CELL'] : /fax|pager/i.test(label) ? [...t.types, 'FAX'] : t.types
        phones.push({ raw: t.value, e164, label, types: t.types, idx, rank: phoneRank(kinds) })
      })
      phones.sort((a, b) => a.rank - b.rank || a.idx - b.idx)
      const name = cur.fn || cur.n || cur.org || ''
      if (!phones.length) skippedNoPhone++
      else contacts.push({ name, phones: phones.map(({ raw: r, e164, label, types }) => ({ raw: r, e164, label, types })) })
      cur = null
      continue
    }
    if (!cur) continue
    const c = colonAt(line)
    if (c < 0) continue
    const { group, name, params } = parseHead(line.slice(0, c))
    let value = line.slice(c + 1)
    const enc = (params.ENCODING || []).map((x) => x.toUpperCase())
    if (enc.includes('QUOTED-PRINTABLE')) value = decodeBytes(qpBytes(value), (params.CHARSET || [])[0])
    else if ((params.CHARSET || []).length && !/^[\x00-\x7F]*$/.test(value)) { /* already decoded text */ }
    if (name === 'FN' && !cur.fn) cur.fn = unescapeText(value)
    else if (name === 'N' && !cur.n) cur.n = nameFromN(value)
    else if (name === 'ORG' && !cur.org) cur.org = unescapeText(splitUnescaped(value, ';')[0])
    else if (name === 'TEL') {
      let v = value.trim()
      if (/^tel:/i.test(v)) v = v.slice(4)
      try { v = decodeURIComponent(v) } catch { /* keep */ }
      cur.tels.push({ value: unescapeText(v), types: params.TYPE || [], group })
    } else if (name === 'X-ABLABEL' && group) {
      cur.labels[group] = unescapeText(value).replace(/^_\$!<|>!\$_$/g, '')
    }
  }
  return { contacts, skippedNoPhone, total }
}

// ───────────── paste / CSV ─────────────
// Pull every phone-looking run out of a line; what is left is the name.
const PHONE_RUN = /\+?\(?\d[\d\s().\-]{5,}\d/g

function splitCsv(line) {
  const out = []; let cur = ''; let q = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++ } else q = !q; continue }
    if ((ch === ',' || ch === '\t' || ch === ';') && !q) { out.push(cur); cur = ''; continue }
    cur += ch
  }
  out.push(cur)
  return out.map((s) => s.trim())
}

const HEADER_WORDS = /^(name|full name|display name|first name|last name|phone|phone number|mobile|cell|tel|telephone|number)$/i

// "Name, 313-555-0101" · "3135550101 Name" · "Name\t313-555-0101" · CSV with a header. -> { contacts, skippedNoPhone, badPhones }
export function parsePastedContacts(text) {
  const contacts = []
  let skippedNoPhone = 0
  const badPhones = []
  for (const rawLine of String(text ?? '').split(/\r\n|\n|\r/)) {
    const line = rawLine.trim()
    if (!line) continue
    const cells = splitCsv(line)
    if (cells.length && cells.every((c) => !c || HEADER_WORDS.test(c))) continue
    const phones = []
    const nameParts = []
    for (const cell of cells.length > 1 ? cells : [line]) {
      const runs = cell.match(PHONE_RUN) || []
      let rest = cell
      let found = false
      for (const run of runs) {
        const e164 = invitePhone(run)
        if (e164) { phones.push({ raw: run.trim(), e164 }); found = true; rest = rest.replace(run, ' ') }
        else if (digitsOf(run).length >= 7) { badPhones.push(run.trim()); rest = rest.replace(run, ' '); found = true }
      }
      const cleaned = rest.replace(/[<>"|;]+/g, ' ').replace(/\s+/g, ' ').trim()
      if (cleaned && !/^[-–—]+$/.test(cleaned)) nameParts.push(cleaned)
      void found
    }
    const uniq = []
    for (const p of phones) if (!uniq.some((u) => u.e164 === p.e164)) uniq.push(p)
    const name = nameParts.join(' ').replace(/\s+/g, ' ').trim()
    if (!uniq.length) { skippedNoPhone++; continue }
    contacts.push({ name, phones: uniq.map((p) => ({ ...p, label: '', types: [] })) })
  }
  return { contacts, skippedNoPhone, badPhones }
}

// Android Contact Picker: navigator.contacts.select(['name', 'tel'], { multiple: true }) -> [{ name: [...], tel: [...] }]
export function fromPickerContacts(list) {
  const contacts = []
  let skippedNoPhone = 0
  for (const c of Array.isArray(list) ? list : []) {
    const name = String((c?.name || []).find(Boolean) || '').replace(/\s+/g, ' ').trim()
    const phones = []
    for (const t of c?.tel || []) {
      const e164 = invitePhone(t)
      if (e164 && !phones.some((p) => p.e164 === e164)) phones.push({ raw: String(t), e164, label: '', types: [] })
    }
    if (!phones.length) { skippedNoPhone++; continue }
    contacts.push({ name, phones })
  }
  return { contacts, skippedNoPhone }
}

export const canPickContacts = (nav = typeof navigator !== 'undefined' ? navigator : null) =>
  !!nav && 'contacts' in nav && !!nav.contacts && 'select' in nav.contacts

// ───────────── staging rows ─────────────
let seq = 0
export const newRowId = () => 'r' + Date.now().toString(36) + (seq++).toString(36)

// Turn imported contacts into review rows. Default: included, VIP on, no free ticket.
export function contactsToRows(contacts) {
  return (contacts || []).map((c) => ({
    id: newRowId(),
    include: true,
    name: c.name || '',
    phones: c.phones,
    phone: c.phones[0]?.e164 || '',
    vip: true,
    freeEventId: '',
  }))
}

// Add rows to the staging list, merging by phone number: a person already staged (by any of their numbers) is not added twice;
// their extra numbers and a missing name are filled in. Also flags rows whose phone already has an invite (existingPhones: Set of e164).
export function mergeRows(existing, incoming) {
  const out = existing.map((r) => ({ ...r, phones: [...r.phones] }))
  let merged = 0
  for (const row of incoming) {
    const keys = new Set([row.phone, ...row.phones.map((p) => p.e164)].filter(Boolean))
    const hit = out.find((r) => [r.phone, ...r.phones.map((p) => p.e164)].some((k) => k && keys.has(k)))
    if (hit) {
      merged++
      for (const p of row.phones) if (!hit.phones.some((q) => q.e164 === p.e164)) hit.phones.push(p)
      if (!hit.name && row.name) hit.name = row.name
      continue
    }
    out.push(row)
  }
  return { rows: out, merged }
}

// Rows -> the p_rows for admin_upsert_profile_invites. Validates names and phones first.
export function rowsToUpsert(rows) {
  const picked = rows.filter((r) => r.include)
  const errors = []
  const payload = []
  const seen = new Set()
  for (const r of picked) {
    const nm = String(r.name || '').replace(/\s+/g, ' ').trim()
    const ph = invitePhone(r.phone)
    const who = nm || prettyPhone(r.phone) || 'a row'
    if (!nm) errors.push('Add a display name for ' + (prettyPhone(r.phone) || 'every selected contact'))
    else if (nm.length > 40) errors.push(who + ': display names can be up to 40 characters')
    if (!ph) errors.push(who + ': check the phone number')
    else if (seen.has(ph)) errors.push(who + ': ' + prettyPhone(ph) + ' is on two selected rows')
    if (ph) seen.add(ph)
    const item = { phone: ph, display_name: nm, vip_badge: r.vip !== false }
    if (r.freeEventId) item.free_event_id = r.freeEventId
    // attached page: only sent when this row's page was picked or removed here, so re-saving never drops a page set earlier
    if (r.pageTouched) { item.page_kind = r.page?.kind || null; item.page_id = r.page?.id || null }
    else if (r.hadFreeEvent) item.free_event_id = null // was attached before and is switched off now (unclaimed invites only)
    payload.push(item)
  }
  return { payload, errors: [...new Set(errors)], count: picked.length }
}
