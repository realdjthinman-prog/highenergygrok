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
  psql(['-f', legacy])
  const t0 = Date.now()
  psql(['-f', join(dir, 'eval_run.sql')])
  console.log(`replayed old-site events through the matcher in ${((Date.now() - t0) / 1000).toFixed(1)}s`)
  console.log('strict truth = the old site\'s recurringGroupId:')
  process.stdout.write(psql(['-f', join(dir, 'eval_report.sql')]))
}
