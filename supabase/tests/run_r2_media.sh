#!/usr/bin/env bash
# R2 media move: migration, seed, claim/record, rewrite, re-run, undo and permissions against a throwaway local
# Postgres loaded with the REAL live rows (load_real.sql, read-only copy; see run_legacy_merge.sh) plus the legacy
# flyer_history rows from the 2026-12-04 export (the Replit dev-preview / replit.app URLs live there).
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
export PGHOST=${PGHOST:-/tmp} PGPORT=${PGPORT:-54371} PGUSER=${PGUSER:-postgres}
T=$(cd "$(dirname "$0")" && pwd); M=$T/../migrations; DEP=$T/../deploy; R=$T/../..
W=${MERGE_DATA:-/workspace/high-energy/auth-dedup-pg/merge}
X=${R2_EXTRA:-/workspace/high-energy/migration-data/prod-2026-12-04}
DB=r2_media_test; TMP=$(mktemp -d)
BASE=https://pub-0123456789abcdef0123456789abcdef.r2.dev
q() { psql -v ON_ERROR_STOP=1 -q -At -d $DB "$@"; }
fail() { echo "FAIL $*"; exit 1; }

psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $DB" -c "create database $DB" -c "alter database $DB set search_path = \"\$user\", public, extensions" -c "alter database $DB set timezone = 'UTC'"
sed "s/:ID_TYPE/uuid/; s/:ID_DEFAULT/default gen_random_uuid()/; s/event_date date,/event_date timestamptz,/" $T/stub_events.sql | q
q -f $T/stub_supabase_auth_storage.sql
q -c "create schema if not exists extensions; create extension if not exists pg_trgm with schema extensions; grant usage on schema extensions to anon, authenticated, service_role" -c "grant usage on schema public to anon, authenticated, service_role"
q -f $M/20261203090000_he_people_venues_schema.sql -f $M/20261203000000_events_legacy_columns.sql -f $M/20261204000000_flyer_history.sql
q -f $M/20261205000000_matching_on_he_schema.sql -f $M/20261206000000_restrict_anon_publish.sql -f $M/20261207000000_original_feed_rules.sql
q -f $W/load_real.sql >/dev/null
for f in 20261208000000_flyer_media 20261209000000_auth_ownership 20261209010000_flyer_fingerprints 20261209020000_flyer_dedup_engine; do q -f $M/$f.sql >/dev/null; done
node $R/scripts/r2-keys-parity.mjs history $X | q >/dev/null
U=0b6d1c1e-3f7a-4d2b-9c1e-2a3b4c5d6e7f
q -c "insert into auth.users (id, email) values ('$U', 'owner@test') on conflict do nothing"
q -c "insert into storage.objects (bucket_id, name) values ('flyers', 'u/$U/1700000000000-abc.jpg'), ('flyers', 'u/$U/1700000000001-def.mp4')"
q -c "update public.events set flyer_url = 'https://amcigukirevotwxzjlxq.supabase.co/storage/v1/object/public/flyers/u/$U/1700000000000-abc.jpg', owner_id = '$U' where id = (select id from public.events order by id limit 1)"
echo "── loaded: events $(q -c 'select count(*) from public.events'), event_media $(q -c 'select count(*) from public.event_media'), flyer_history $(q -c 'select count(*) from public.flyer_history')"

q -f $M/20261210000000_r2_media.sql >/dev/null
q -f $M/20261210000000_r2_media.sql >/dev/null && echo "── migration applied twice (re-run safe)"

# key parity JS vs SQL on every value in every media column + edge cases
q -c "copy (select json_build_object('v', v, 'key', s.key, 'src', s.src, 'alt', s.alt, 'origin', s.origin) from (
        select flyer_url v from public.events union select flyer_original_url from public.events union select flyer_media_url from public.events
        union select url from public.event_media union select thumbnail_url from public.event_media union select url from public.flyer_history
        union select unnest(array['//highenergy.app/storage/flyers/a.jpg','/flyers/a.png','/objects//objects/uploads/a.jpg','storage/flyers/a.png',
          'https://www.instagram.com/p/x/','https://highenergy.app.evil.com/storage/flyers/a.jpg','/storage/../x','https://highenergy.app/',
          'https://amcigukirevotwxzjlxq.supabase.co/storage/v1/object/public/flyers/other/a.jpg','data:image/png;base64,x','HTTPS://HighEnergy.App/objects/uploads/A.JPG?x=1#y'])
      ) t cross join lateral he_private.media_source(v) s where v is not null) to stdout" > $TMP/parity.jsonl
node $R/scripts/r2-keys-parity.mjs compare $TMP/parity.jsonl

# seed (SQL editor / service role session)
seed=$(q -c "select public.media_migration_seed()")
echo "── seed: $seed"
total=$(q -c "select count(*) from he_private.media_migration")
[ "$total" -ge 300 ] || fail "expected 300+ files, got $total"
[ "$(q -c "select count(*) from he_private.media_migration where key like 'u/$U/%'")" = 2 ] || fail "bucket objects not listed"
[ "$(q -c "select count(*) from he_private.media_migration where key like 'legacy/objects/uploads/01c00677%' and src like 'https://highenergy.app/%' or (origin='replit' and alt like 'https://highenergy.app/%')")" -ge 1 ] || fail "replit alt"
dev=$(q -c "select count(*) from he_private.media_migration where origin = 'replit'")
echo "   files: $total (replit-only: $dev, bucket: 2); by origin: $(q -c "select string_agg(origin || '=' || n, ' ') from (select origin, count(*) n from he_private.media_migration group by 1 order by 1) x")"
[ "$(q -c "select public.media_migration_seed()->>'new'")" = 0 ] || fail "second seed added rows"

# permissions: anon / authenticated cannot touch the manifest
for role in anon authenticated; do
  if q -c "set role $role; select public.media_migration_status()" >/dev/null 2>&1; then fail "$role can call media_migration_status"; fi
  if q -c "set role $role; select count(*) from he_private.media_migration" >/dev/null 2>&1; then fail "$role can read the manifest"; fi
done
echo "   anon / authenticated: no access to the manifest or its functions"

# claim / record semantics
q -c "select public.media_migration_config('$BASE/')" >/dev/null
[ "$(q -c "select value from he_private.settings where key='r2_public_base'")" = "$BASE" ] || fail "base"
if q -c "select public.media_migration_config('http://evil')" >/dev/null 2>&1; then fail "accepted a bad base"; fi
c1=$(q -c "select count(*) from public.media_migration_claim('copy', 5)"); c2=$(q -c "select count(*) from public.media_migration_claim('copy', 5)")
[ "$c1" = 5 ] && [ "$c2" = 5 ] || fail "claim $c1 $c2"
[ "$(q -c "select count(*) from he_private.media_migration where claimed_at is not null")" = 10 ] || fail "claims not disjoint"
SHA=$(printf 'a%.0s' {1..64})
id1=$(q -c "select id from he_private.media_migration where claimed_at is not null order by id limit 1")
[ "$(q -c "select public.media_migration_record($id1, 'copy', true, '{\"sha256\":\"$SHA\",\"bytes\":10,\"content_type\":\"image/jpeg\",\"etag\":\"e\",\"used_src\":\"x\"}')")" = copied ] || fail record
[ "$(q -c "select public.media_migration_record($id1, 'verify', true, '{\"r2_sha256\":\"$(printf 'b%.0s' {1..64})\",\"bytes\":10}')")" = failed ] || fail "mismatch should fail"
[ "$(q -c "select public.media_migration_record($id1, 'copy', true, '{\"sha256\":\"$SHA\",\"bytes\":10}')")" = copied ] || fail recopy
[ "$(q -c "select public.media_migration_record($id1, 'verify', true, '{\"r2_sha256\":\"$SHA\",\"bytes\":10}')")" = verified ] || fail verify
echo "   claim/record: disjoint claims, checksum mismatch -> failed -> recopied -> verified"

# simulate the copy job: every file verified except the dead -thumb.webp
q -c "update he_private.media_migration set status = case when key like '%f438de15-93b2-4a19-b5fd-6c4ef21584db-thumb.webp' then 'dead' else 'verified' end,
        sha256 = coalesce(sha256, '$SHA'), bytes = coalesce(bytes, 1), claimed_at = null"
dead=$(q -c "select count(*) from he_private.media_migration where status = 'dead'")

snap() { q -c "select md5(string_agg(x, '|' order by x)) from (select e::text x from public.events e union all select m::text from public.event_media m union all select h::text from public.flyer_history h) s"; }
orig_snap=$(snap)
q -f $DEP/r2-media/check_r2_media.sql >/dev/null && [ "$(snap)" = "$orig_snap" ] || fail "check before rewrite"
orig_original=$(q -c "select md5(string_agg(coalesce(flyer_original_url,''), '|' order by id)) from public.events")
legacy_refs=$(q -c "select count(*) from he_private.media_refs() where rewrite")
dead_refs=$(q -c "select count(*) from he_private.media_refs() r join he_private.media_migration m using (key) where r.rewrite and m.status <> 'verified'")

out=$(q -f $DEP/r2-media/r2_rewrite.sql | tail -1)
echo "── rewrite: $out"
changed=$(echo "$out" | cut -d'|' -f2); left=$(echo "$out" | cut -d'|' -f5)
[ "$changed" = $((legacy_refs - dead_refs)) ] || fail "changed $changed expected $((legacy_refs - dead_refs))"
[ "$left" = "$dead_refs" ] || fail "left $left expected $dead_refs (refs to dead files only)"
[ "$(q -c "select count(*) from public.events where flyer_url like '/storage/%' or flyer_url like '/objects/%' or flyer_url like 'https://highenergy.app/%'")" = 0 ] || fail "legacy event flyers left"
[ "$(q -c "select count(*) from public.events where flyer_url like '$BASE/legacy/%'")" -ge 290 ] || fail "events not on R2"
[ "$(q -c "select flyer_url from public.events order by id limit 1")" = "$BASE/u/$U/1700000000000-abc.jpg" ] || fail "supabase upload not rewritten to same key"
[ "$(q -c "select count(*) from public.flyer_history where url like '%replit%'")" = 0 ] || fail "replit urls left in flyer_history"
[ "$(q -c "select md5(string_agg(coalesce(flyer_original_url,''), '|' order by id)) from public.events")" = "$orig_original" ] || fail "provenance column changed"
sample=$(q -c "select flyer_url from public.events where flyer_url like '$BASE/legacy/%' limit 1")
node -e "import('$R/src/lib/flyer.js').then(m => { const s = m.flyerSrc(process.argv[1], { w: 640 }); if (!s.startsWith('/api/flyer?r=legacy%2F')) { console.error('flyerSrc', s); process.exit(1) } })" "$sample"
echo "   $changed rows now on R2, $left left (all point at dead files); flyer_original_url untouched; app maps the new URLs to /api/flyer?r="

q -f $DEP/r2-media/check_r2_media.sql > /dev/null 2>&1 || true
q -f $DEP/r2-media/check_r2_media.sql > $TMP/check.txt
echo "   check: $(head -1 $TMP/check.txt)"
[ "$(head -1 $TMP/check.txt | cut -d'|' -f14)" = 0 ] || fail "broken_r2_refs"

s2=$(snap); out2=$(q -f $DEP/r2-media/r2_rewrite.sql | tail -1)
[ "$(echo "$out2" | cut -d'|' -f2)" = 0 ] && [ "$(snap)" = "$s2" ] || fail "second rewrite changed data: $out2"
echo "   second rewrite: no change"

# new uploads on R2 are accepted; foreign / legacy keys are not
[ "$(q -c "select public.he_media_url_ok('$BASE/u/$U/1700-x.mp4')")" = t ] || fail "r2 upload url rejected"
[ "$(q -c "select public.he_media_url_ok('https://amcigukirevotwxzjlxq.supabase.co/storage/v1/object/public/flyers/u/$U/a.mp4')")" = t ] || fail "supabase url rejected"
for bad in "$BASE/legacy/objects/uploads/x" "https://evil.r2.dev/u/$U/a.mp4" "$BASE/u/$U/../a.mp4" "$BASE/u/notauuid/a.mp4"; do
  [ "$(q -c "select public.he_media_url_ok('$bad')")" = f ] || fail "accepted $bad"; done
eid=$(q -c "select id from public.events order by id limit 1")
[ "$(q -c "select public.set_event_flyer_media('$eid', 'video', '$BASE/u/$U/1700000000001-def.mp4')")" = t ] || fail "set_event_flyer_media r2"
[ "$(q -c "select public.he_storage_referenced('u/$U/1700000000001-def.mp4')")" = t ] || fail "sweep would delete a file used via its R2 URL"
[ "$(q -c "select public.he_storage_referenced('u/$U/never-used.jpg')")" = f ] || fail "unused file kept"
q -c "update public.events set flyer_media_type = 'image', flyer_media_url = null where id = '$eid'"
echo "   uploads: R2 u/<user>/ URLs accepted (flyer media), legacy/foreign/odd keys refused; sweep sees R2 references"

out3=$(q -f $DEP/r2-media/r2_rewrite_undo.sql | tail -1)
echo "── undo: $out3"
[ "$(echo "$out3" | cut -d'|' -f2)" = "$changed" ] || fail "undo restored a different count"
[ "$(snap)" = "$orig_snap" ] || fail "undo did not restore every value"
[ "$(q -f $DEP/r2-media/r2_rewrite_undo.sql | tail -1 | cut -d'|' -f2)" = 0 ] || fail "second undo changed rows"
echo "   every value restored exactly; second undo: no change"
out4=$(q -f $DEP/r2-media/r2_rewrite.sql | tail -1)
[ "$(echo "$out4" | cut -d'|' -f2)" = "$changed" ] || fail "rewrite after undo: $out4"
echo "   rewrite after undo works again ($changed rows)"
# later: custom domain (one line edit), and back
cb=$(q -f $DEP/r2-media/r2_change_public_base.sql | tail -1)
[ "$(q -c "select count(*) from public.events where flyer_url like 'https://media.highenergy.app/legacy/%'")" -ge 290 ] || fail "custom domain: $cb"
[ "$(q -c "select count(*) from public.events where flyer_url like '$BASE/%'")" = 0 ] || fail "old base left"
[ "$(q -f $DEP/r2-media/r2_change_public_base.sql | tail -1 | cut -d'|' -f4)" = 0 ] || fail "second base change changed rows"
[ "$(q -c "select public.he_media_url_ok('https://media.highenergy.app/u/$U/a.jpg')")" = t ] || fail "uploads on new base"
out5=$(q -f $DEP/r2-media/r2_rewrite_undo.sql | tail -1); [ "$(snap)" = "$orig_snap" ] || fail "undo after base change: $out5"
echo "   custom domain: $(echo $cb | cut -d'|' -f4) rows moved to https://media.highenergy.app; re-run no change; undo still restores the originals"
rm -rf $TMP
echo "R2 MEDIA SQL TESTS PASSED"
