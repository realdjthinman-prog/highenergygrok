#!/usr/bin/env node
// Series matcher evaluation + smoke tests on a scratch Postgres database (never a real project).
//
//   node scripts/series-eval.mjs [path/to/backup.sql]
//
// Connection: the usual PG* variables (PGHOST, PGPORT, PGUSER, PGPASSWORD). The database named by SERIES_EVAL_DB
// (default "series_eval") is DROPPED and recreated. Needs psql, python3 and the pg_trgm extension.
// Without a backup path only the synthetic smoke tests run. With it, the old site's events are replayed through the
// matcher in upload order with their recurringGroupId hidden, and precision/recall are printed.
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dir = join(root, 'supabase/tests/series')
const migration = join(root, 'supabase/migrations/20261206000000_series_auto_detect.sql')
const db = process.env.SERIES_EVAL_DB || 'series_eval'
const backup = process.argv[2]

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 28, ...opts })
  if (r.status !== 0) {
    process.stderr.write(r.stdout || '')
    process.stderr.write(r.stderr || '')
    throw new Error(`${cmd} ${args.join(' ')} failed (${r.status})`)
  }
  return r.stdout
}
const psql = (args, database = db) => run('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', database, ...args], { env: { ...process.env, PGOPTIONS: '-c client_min_messages=warning' } })

psql(['-c', `drop database if exists ${db}`, '-c', `create database ${db}`], 'postgres')
psql(['-f', join(dir, 'eval_schema.sql')])
psql(['-f', migration])
psql(['-f', migration]) // idempotent: a second run must succeed too
process.stdout.write(psql(['-f', join(dir, 'series_smoke.sql')]))

if (backup) {
  const tmp = mkdtempSync(join(tmpdir(), 'series-eval-'))
  const legacy = join(tmp, 'legacy.sql')
  writeFileSync(legacy, run('python3', [join(dir, 'legacy_extract.py'), backup]))
  const fresh = (name) => {
    psql(['-c', `drop database if exists ${name}`, '-c', `create database ${name}`], 'postgres')
    psql(['-f', join(dir, 'eval_schema.sql')], name)
    psql(['-f', migration], name)
    psql(['-f', legacy], name)
  }
  const opts = (skip) => ({ env: { ...process.env, PGOPTIONS: `-c client_min_messages=warning -c he.skip_copies=${skip}` } })
  const replay = (name, skip) => {
    fresh(name)
    const t0 = Date.now()
    run('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', name, '-f', join(dir, 'eval_run.sql')], opts(skip))
    console.log(`replayed in ${((Date.now() - t0) / 1000).toFixed(1)}s`)
    process.stdout.write(psql(['-f', join(dir, 'eval_report.sql')], name))
  }
  console.log('\n=== A. every old-site event replayed (includes the script-generated copies), group ids hidden ===')
  replay(db, 0)
  console.log('\n=== B. only REAL uploads replayed (script-generated copies removed): what the new system will actually see ===')
  replay(`${db}_real`, 1)
  console.log('\n=== C. generated-copy report on the old data as it was ===')
  fresh(`${db}_legacy`)
  psql(['-f', join(dir, 'eval_load_legacy.sql')], `${db}_legacy`)
  process.stdout.write(psql(['-f', join(dir, 'generated_copies_report.sql')], `${db}_legacy`))
}
