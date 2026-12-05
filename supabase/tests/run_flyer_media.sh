#!/usr/bin/env bash
# Flyer media migration + paste file against a THROWAWAY local Postgres (uuid events stub). Synthetic data only.
# Usage: PGHOST=/tmp PGPORT=54329 PGUSER=postgres supabase/tests/run_flyer_media.sh
set -euo pipefail
cd "$(dirname "$0")"
db=hee_flyer_media_test
q() { psql -v ON_ERROR_STOP=1 -q -d "$db" "$@"; }
psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $db" -c "create database $db"
sed "s/:ID_TYPE/uuid/; s/:ID_DEFAULT/default gen_random_uuid()/" stub_events.sql | q
# stub of Supabase's storage.buckets (restrictive on purpose: the paste file must widen it)
q -c "create schema storage; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      insert into storage.buckets values ('flyers','flyers',true, 5242880, array['image/jpeg','image/png']);"
echo "── paste file, run twice (idempotent)"
for i in 1 2; do q -f ../deploy/flyer_media_paste.sql 2>&1 | grep -E "NOTICE|ERROR" | sed 's/^psql:[^ ]* //' ; echo "-- run $i done"; done
q -At -c "select 'bucket: ' || file_size_limit || ' ' || allowed_mime_types::text from storage.buckets where id='flyers'"
echo "── a bucket with no limits stays untouched"
q -c "update storage.buckets set file_size_limit = null, allowed_mime_types = null"
q -f ../deploy/flyer_media_paste.sql 2>&1 | grep -E "bucket (before|after)"
echo "── missing bucket is created public with no size or MIME limit"
q -c "delete from storage.buckets"
q -f ../deploy/flyer_media_paste.sql 2>&1 | grep -E "NOTICE|ERROR" | sed 's/^psql:[^ ]* //'
got=$(q -At -c "select public::text || '|' || coalesce(file_size_limit::text, 'null') || '|' || coalesce(allowed_mime_types::text, 'null') from storage.buckets where id = 'flyers'")
[ "$got" = "true|null|null" ] || { echo "FAIL: expected created flyers bucket public|null|null, got $got"; exit 1; }
echo "── tests"
q -c "grant usage on schema public to anon; grant select on public.events to anon" 
q -f flyer_media_test.sql
