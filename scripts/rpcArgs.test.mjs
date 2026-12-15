// Static check: every supabase.rpc('fn', { p_a, p_b }) / svc('fn', {...}) call in the app and API names only parameters the latest
// migration that defines public.fn declares. A misspelt argument makes PostgREST answer PGRST202 ("function not found"), which the
// profile screens read as "not deployed" and silently fall back on. Calls to functions no migration defines are skipped.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const walk = (dir, out = []) => {
  for (const f of readdirSync(dir)) {
    if (f === 'node_modules' || f.startsWith('.')) continue
    const p = join(dir, f)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(m?js|jsx)$/.test(f) && !/\.test\.m?js$/.test(f)) out.push(p)
  }
  return out
}

// fn -> Set(param names), from the migrations in filename order (a later definition replaces an earlier one with the same name)
const params = new Map()
const migDir = join(root, 'supabase/migrations')
for (const f of readdirSync(migDir).filter(f => f.endsWith('.sql')).sort()) {
  const sql = readFileSync(join(migDir, f), 'utf8')
  const re = /create\s+or\s+replace\s+function\s+public\.([a-z0-9_]+)\s*\(([^)]*)\)/gi
  const seen = new Map()
  for (const m of sql.matchAll(re)) {
    const names = m[2].split(',').map(a => a.trim().split(/\s+/)[0]).filter(n => /^[a-z_][a-z0-9_]*$/i.test(n) && !/^(text|uuid|int|integer|jsonb|boolean|date|timestamptz|bigint|smallint|numeric)$/i.test(n))
    const prev = seen.get(m[1]) || new Set()
    names.forEach(n => prev.add(n.toLowerCase()))
    seen.set(m[1], prev)
  }
  for (const [k, v] of seen) params.set(k, v)
}

const bad = []
let checked = 0
for (const file of [...walk(join(root, 'src')), ...walk(join(root, 'api'))]) {
  const src = readFileSync(file, 'utf8')
  for (const m of src.matchAll(/\b(?:rpc|svc)\(\s*'([a-z0-9_]+)'\s*,\s*\{([^{}]*)\}/g)) {
    const fn = m[1]
    if (!params.has(fn)) continue
    let inner = m[2]
    for (let i = 0; i < 5; i++) inner = inner.replace(/\([^()]*\)|\[[^[\]]*\]/g, '')
    const keys = [...inner.matchAll(/(?:^|,)\s*([A-Za-z_][A-Za-z0-9_]*)\s*(?::|,|$)/g)].map(k => k[1])
    for (const k of keys) {
      checked++
      if (!params.get(fn).has(k.toLowerCase())) bad.push(`${file.replace(root, '')}: ${fn}(${k}) — declared: ${[...params.get(fn)].join(', ') || '(none)'}`)
    }
  }
}
assert.ok(checked > 20, 'found the rpc calls')
assert.deepEqual(bad, [], 'rpc arguments must match the migrations:\n' + bad.join('\n'))
console.log('rpc args OK (' + checked + ' arguments checked)')
