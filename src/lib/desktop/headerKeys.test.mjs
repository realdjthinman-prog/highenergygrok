import assert from 'node:assert/strict'
import { isSearchHotkey, menuIndex } from '../headerKeys.js'

const ev = (o) => ({ key: '', target: { tagName: 'BODY' }, ...o })
assert.equal(isSearchHotkey(ev({ key: '/' })), true)
assert.equal(isSearchHotkey(ev({ key: 'k', metaKey: true })), true)
assert.equal(isSearchHotkey(ev({ key: 'K', ctrlKey: true })), true)
assert.equal(isSearchHotkey(ev({ key: 'k' })), false)
assert.equal(isSearchHotkey(ev({ key: '/', target: { tagName: 'INPUT' } })), false)
assert.equal(isSearchHotkey(ev({ key: '/', target: { tagName: 'textarea' } })), false)
assert.equal(isSearchHotkey(ev({ key: '/', target: { tagName: 'DIV', isContentEditable: true } })), false)
assert.equal(isSearchHotkey(ev({ key: '/', ctrlKey: true })), false)
assert.equal(isSearchHotkey(ev({ key: '/', defaultPrevented: true })), false)
assert.equal(isSearchHotkey(ev({ key: '/', isComposing: true })), false)
assert.equal(isSearchHotkey(null), false)
// Cmd+K works even while a field has focus (it cannot be typed text).
assert.equal(isSearchHotkey(ev({ key: 'k', metaKey: true, target: { tagName: 'INPUT' } })), true)

assert.equal(menuIndex('ArrowDown', -1, 4), 0)
assert.equal(menuIndex('ArrowDown', 3, 4), 0)
assert.equal(menuIndex('ArrowUp', 0, 4), 3)
assert.equal(menuIndex('ArrowUp', -1, 4), 3)
assert.equal(menuIndex('Home', 2, 4), 0)
assert.equal(menuIndex('End', 0, 4), 3)
assert.equal(menuIndex('a', 0, 4), -1)
assert.equal(menuIndex('ArrowDown', 0, 0), -1)
console.log('headerKeys ok')
