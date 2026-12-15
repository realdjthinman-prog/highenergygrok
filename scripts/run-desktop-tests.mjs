// Runs every src/lib/desktop/*.test.mjs (the desktop-pass tests). One file per concern, so each PR adds files instead of editing the long "test" line in package.json.
import { readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
const dir = new URL('../src/lib/desktop/', import.meta.url)
const files = readdirSync(dir).filter(f => f.endsWith('.test.mjs')).sort()
let bad = 0
for (const f of files) {
  const r = spawnSync(process.execPath, [new URL(f, dir).pathname], { stdio: 'inherit' })
  if (r.status !== 0) { console.error('FAILED ' + f); bad++ }
}
console.log(bad ? bad + ' desktop test file(s) failed' : 'desktop tests passed (' + files.length + ' files)')
process.exit(bad ? 1 : 0)
