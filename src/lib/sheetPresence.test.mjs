import assert from 'node:assert/strict'
// Source-contract test (the hook needs React + a DOM): the body signal is a counter-driven class + data attribute, and nothing
// is measured or written as an inherited custom property (that restyled the whole 250-slide carousel on every sheet open).
import { readFileSync } from 'node:fs'
const src = readFileSync(new URL('./sheetPresence.js', import.meta.url), 'utf8')
assert.match(src, /classList\.add\('sheet-open'\)/)
assert.match(src, /classList\.remove\('sheet-open'\)/)
assert.match(src, /export function useSheetPresence/)
assert.doesNotMatch(src, /setProperty|getBoundingClientRect|ResizeObserver|MutationObserver/)
console.log('sheetPresence tests passed')
