// "One link per person" on New pass (/me/events/<id>/passes/new).
// PR #230 replaced the per-link names state (recipients) with per-recipient rows (personRows: name + ticket count),
// but left the old "Recipient names (optional, one per link)" block in the JSX. That block read the removed
// "recipients" variable whenever One link per person was picked (qty starts at 50), so the screen crashed with
// ReferenceError: recipients is not defined and the app's ErrorBoundary showed "Something went wrong / Reload".
// Run: node src/lib/passNewPerson.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const src = readFileSync(new URL('../pages/passes/PassNew.jsx', import.meta.url), 'utf8')

assert.doesNotMatch(src, /\brecipients\b|\bsetRecipients\b/, 'the removed per-link names state is not read any more')

// the One link per person editor is rendered: one row per recipient with a name and a ticket count, plus "Add another person"
assert.match(src, /\{kind === 'person' && \(\s*<div data-testid="pass-person-rows">/, 'One link per person shows the recipient rows')
assert.match(src, /personRows\.map\(\(row, i\) =>/, 'rows come from personRows')
assert.match(src, /data-testid="pass-person-add"/, 'can add another recipient')
assert.match(src, /kind !== 'person' && \(\s*<label[^]*?data-testid="pass-recipient"/, 'the single recipient name stays for link and batch')
console.log('passNewPerson tests passed')
