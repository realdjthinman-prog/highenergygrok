import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { FORM_GRID, FORM_MEDIA, FORM_MAIN, FORM_WIDE } from '../formLayout.js'

// Every class is lg-gated, so phones and tablets keep the single column.
for (const cls of [FORM_WIDE, FORM_GRID, FORM_MEDIA, FORM_MAIN].flatMap(s => s.split(' ').filter(c => c !== 'min-w-0'))) assert.ok(cls.startsWith('lg:'), 'not lg-gated: ' + cls)

// Create and Edit both use the shared tokens (so one cannot change without the other).
const src = (p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8')
for (const f of ['pages/CreateEvent.jsx', 'components/EventEditForm.jsx']) {
  const s = src(f)
  assert.match(s, /from '\.\.?\/(\.\.\/)?lib\/formLayout'/, f + ' must import formLayout')
  for (const k of ['FORM_GRID', 'FORM_MEDIA', 'FORM_MAIN']) assert.ok(s.includes(k), f + ' must use ' + k)
}
assert.ok(src('components/EventEditSheet.jsx').includes('FORM_WIDE'), 'the edit screen must use FORM_WIDE')
assert.ok(src('pages/CreateEvent.jsx').includes('FORM_WIDE'), 'create must use FORM_WIDE')
console.log('formLayout ok')
