-- Merge legacy duplicate events: same flyer file, same date, same event (34 groups, 35 copies)
-- Generated 2026-12-05 from the live rows (read only). Paste the whole file in the Supabase SQL editor and Run.
-- Needs the 2026-12-09 migrations only for the redirect (public.resolve_event_id is created here too, so it works either way). Three Afro Plus Dancehall keepers have their start time cleared: the flyer prints none.
-- Safe to run twice: groups that are already merged, or whose rows changed since the plan was made, are skipped.
-- Nothing is deleted: copies are hidden (and marked removed when that column exists), and he_private.event_merges keeps a
-- snapshot of every row so legacy_duplicate_merge_undo.sql can bring them back. Old /e/<id> links redirect to the kept event.
-- ───────── helpers (safe to re-run) ─────────
create schema if not exists he_private;
revoke all on schema he_private from public, anon, authenticated;

create table if not exists he_private.event_merges (
  merged_id       uuid primary key,          -- the hidden copy (its old /e/<id> links redirect to keeper_id)
  keeper_id       uuid not null,
  batch           text not null,
  merged_at       timestamptz not null default now(),
  snapshot        jsonb not null,            -- the copy's whole row before the merge
  keeper_snapshot jsonb not null,            -- the keeper's whole row before the merge
  filled          jsonb not null default '{}'::jsonb,   -- { column: { old, new } } keeper columns filled from this copy
  moved           jsonb not null default '{}'::jsonb,   -- { rows: [{t,row}], dropped: [{t,row}], parents: [{id,old}] }
  undone_at       timestamptz
);
create table if not exists he_private.event_merge_runs (
  id bigserial primary key, batch text not null, label text, result text not null, at timestamptz not null default now());
alter table he_private.event_merge_runs enable row level security;
revoke all on he_private.event_merge_runs from public, anon, authenticated;
create index if not exists event_merges_keeper_idx on he_private.event_merges (keeper_id);
alter table he_private.event_merges enable row level security;
revoke all on he_private.event_merges from public, anon, authenticated;

-- old link -> current event id (returns the same id when it was not merged). Anyone may call it; it reveals nothing else.
create or replace function public.resolve_event_id(p_id uuid) returns uuid
language sql stable security definer set search_path = public, he_private, pg_temp as $$
  with recursive chain(id, depth) as (
    select p_id, 0
    union all
    select m.keeper_id, c.depth + 1 from chain c join he_private.event_merges m on m.merged_id = c.id and m.undone_at is null where c.depth < 5)
  select id from chain order by depth desc limit 1
$$;
revoke all on function public.resolve_event_id(uuid) from public;
grant execute on function public.resolve_event_id(uuid) to anon, authenticated, service_role;

create or replace function he_private.he_title_junk(t text) returns boolean language sql immutable as $$
  select t is null or btrim(t) = ''
      or btrim(t) ~* '^[0-9a-f]{8}[ -][0-9a-f]{4}[ -][0-9a-f]{4}[ -][0-9a-f]{4}[ -][0-9a-f]{12}( [0-9]+)?$'
      or btrim(t) ~* '^(img|photo|image|screenshot|dsc|pxl)[ _-]?[0-9]'
$$;
create or replace function he_private.he_val_empty(v jsonb) returns boolean language sql immutable as $$
  select v is null or v = 'null'::jsonb or v = '""'::jsonb or v = '[]'::jsonb or v = '{}'::jsonb
$$;
create or replace function he_private.he_time_real(v jsonb) returns boolean language sql immutable as $$
  select jsonb_typeof(v) = 'string' and (v #>> '{}') ~* '^[0-9]{1,2}:[0-9]{2}(:[0-9]{2})?\s*(am|pm)?$'
$$;
-- same expression the plan used to fingerprint each row (protects against edits made after the plan was drawn up)
create or replace function he_private.he_event_guard(j jsonb) returns text language sql immutable as $$
  select md5(concat_ws('|', j->>'title', j->>'venue', j->>'start_time', j->>'end_time', j->>'description', j->>'ticket_url',
                       j->>'flyer_url', j->>'legacy_id', left(j->>'event_date', 10)))
$$;

-- ───────── merge one group ─────────
-- p_copies are merged into p_keeper, in that order. p_guards: { id: md5 } of the rows as planned. p_fp: the keeper's flyer
-- fingerprint (used only if the keeper has none and no copy carries one). Returns a one-line result; never raises for a
-- group that changed (it is skipped), and any failure inside the group rolls the whole group back.
create or replace function he_private.merge_duplicate_events(p_keeper uuid, p_copies uuid[], p_guards jsonb, p_fp jsonb, p_batch text)
returns text language plpgsql security definer set search_path = public, he_private, pg_temp as $$
declare
  ids uuid[] := array[p_keeper] || p_copies;
  i uuid; cp uuid; kj jsonb; cj jsonb; j jsonb; srcs jsonb[] := '{}'; src jsonb; srcname uuid[] := '{}';
  patch jsonb; cols text; rcols text; key text; kv jsonb; sv jsonb; hide jsonb; tbl text; rw record; n_moved int := 0; n_drop int := 0;
  v_moved jsonb; v_filled jsonb; n_stuck int := 0; day0 text; has_fp boolean; fp_keys text[] := array['flyer_hash','flyer_phash','flyer_width','flyer_height','flyer_bytes','flyer_mime','flyer_fp_version','flyer_fp_verified','flyer_storage_paths'];
  skip_keys text[] := array['id','slug','legacy_id','created_at','updated_at','created_by','legacy_created_by','legacy_created_at','status','is_hidden','main_page_status','import_notes','legacy_extra',
                             'share_count','event_date','flyer_url','is_discontinued','status_changed_at','ticketing_mode','is_featured','needs_review','parent_legacy_id','event_tz','flyer_media_type','flyer_media_url',
                             'owner_id','removed_at','removed_by','status_before_removed','hidden_before_removed','hidden_reason','hidden_at','hidden_batch','media_count','inserted_via','primary_extracted','primary_added_by'];
begin
  perform set_config('timezone', 'UTC', true);
  if not exists (select 1 from unnest(p_copies) c where not exists (select 1 from he_private.event_merges m where m.merged_id = c and m.undone_at is null)) then
    return 'already merged, nothing to do';
  end if;
  -- guards: every row exists, is unchanged since the plan, and the copies are not merged already
  foreach i in array ids loop
    select to_jsonb(e) into j from public.events e where e.id = i;
    if j is null then return format('skipped %s: row no longer exists', i); end if;
    if he_private.he_event_guard(j) is distinct from p_guards->>(i::text) then return format('skipped %s: changed since the plan was made', i); end if;
    if i = p_keeper and (j->>'removed_at' is not null or j->>'status' = 'removed') then return 'skipped: keeper was removed'; end if;
    if i = p_keeper and exists (select 1 from he_private.event_merges m where m.merged_id = i and m.undone_at is null) then return 'skipped: keeper was merged into another event'; end if;
    if i <> p_keeper and exists (select 1 from he_private.event_merges m where m.merged_id = i and m.undone_at is null) then return format('skipped %s: already merged', i); end if;
    if day0 is null then day0 := left(j->>'event_date', 10); elsif left(j->>'event_date', 10) <> day0 then return format('skipped %s: not the same day', i); end if;
  end loop;

  select to_jsonb(e) into kj from public.events e where e.id = p_keeper;
  has_fp := kj ? 'flyer_hash';

  -- 1. hide the copies (is_hidden always; the removed mechanism and the series hide columns when they exist)
  foreach cp in array p_copies loop
    select to_jsonb(e) into cj from public.events e where e.id = cp;
    hide := jsonb_build_object('is_hidden', true);
    if cj ? 'hidden_reason' then hide := hide || jsonb_build_object('hidden_reason', 'merged duplicate of ' || p_keeper::text, 'hidden_at', now(), 'hidden_batch', p_batch); end if;
    if cj ? 'removed_at' then
      hide := hide || jsonb_build_object('status_before_removed', cj->'status', 'hidden_before_removed', coalesce((cj->>'is_hidden')::boolean, false), 'status', 'removed', 'removed_at', now());
    end if;
    select string_agg(quote_ident(k), ', '), string_agg('r.' || quote_ident(k), ', ') into cols, rcols from jsonb_object_keys(hide) k;
    execute format('update public.events e set (%s) = (select %s from jsonb_populate_record(null::public.events, $1) r) where e.id = $2', cols, rcols) using hide, cp;
    insert into he_private.event_merges (merged_id, keeper_id, batch, snapshot, keeper_snapshot)
      values (cp, p_keeper, p_batch, cj, kj)
      on conflict (merged_id) do update set keeper_id = excluded.keeper_id, batch = excluded.batch, merged_at = now(), snapshot = excluded.snapshot,
        keeper_snapshot = excluded.keeper_snapshot, filled = '{}', moved = '{}', undone_at = null;
  end loop;

  -- 2. fill the keeper's empty fields from the copies (never overwrite a real value); placeholders (TBD, junk titles) count as empty
  patch := '{}'; v_filled := '{}';
  foreach cp in array p_copies loop
    select to_jsonb(e) into cj from public.events e where e.id = cp;
    for key in select k from jsonb_object_keys(kj) k loop
      continue when key = any (skip_keys) or key = any (fp_keys) or patch ? key;
      kv := kj->key; sv := cj->key;
      if he_private.he_val_empty(sv) then continue; end if;
      if key in ('start_time', 'end_time') then
        continue when he_private.he_time_real(kv) or not he_private.he_time_real(sv);
      elsif key = 'title' then
        continue when not he_private.he_title_junk(kv #>> '{}') or he_private.he_title_junk(sv #>> '{}');
      else
        continue when not he_private.he_val_empty(kv);
      end if;
      patch := patch || jsonb_build_object(key, sv);
      v_filled := v_filled || jsonb_build_object(key, jsonb_build_object('old', kv, 'new', sv, 'from', cp));
    end loop;
  end loop;
  -- the keeper's flyer fingerprint: from a copy that has one, else the planned one
  if has_fp and he_private.he_val_empty(kj->'flyer_hash') then
    src := null;
    foreach cp in array p_copies loop
      select to_jsonb(e) into cj from public.events e where e.id = cp;
      if not he_private.he_val_empty(cj->'flyer_hash') and cj->>'flyer_url' = kj->>'flyer_url' then src := cj; exit; end if;
    end loop;
    if src is null and p_fp is not null and not he_private.he_val_empty(p_fp->'flyer_hash') then src := p_fp; end if;
    if src is not null then
      foreach key in array fp_keys loop
        if kj ? key and src ? key then
          patch := patch || jsonb_build_object(key, src->key);
          v_filled := v_filled || jsonb_build_object(key, jsonb_build_object('old', kj->key, 'new', src->key, 'from', p_copies[1]));
        end if;
      end loop;
    end if;
  end if;
  if patch <> '{}'::jsonb then
    select string_agg(quote_ident(k), ', '), string_agg('r.' || quote_ident(k), ', ') into cols, rcols from jsonb_object_keys(patch) k;
    execute format('update public.events e set (%s) = (select %s from jsonb_populate_record(null::public.events, $1) r) where e.id = $2', cols, rcols) using patch, p_keeper;
  end if;
  -- remember, per copy, which keeper columns it supplied
  foreach cp in array p_copies loop
    update he_private.event_merges m set filled = coalesce((select jsonb_object_agg(k, v) from jsonb_each(v_filled) e(k, v) where (v->>'from')::uuid = cp), '{}')
     where m.merged_id = cp;
  end loop;

  -- 3. repoint everything that references a copy (lineups, media, flyer history, series links ... any uuid event_id column);
  --    a row that would duplicate one the keeper already has (unique constraint) is dropped and remembered
  foreach cp in array p_copies loop
    v_moved := jsonb_build_object('rows', '[]'::jsonb, 'dropped', '[]'::jsonb, 'parents', '[]'::jsonb);
    for tbl in select c.table_name from information_schema.columns c join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
                where c.table_schema = 'public' and c.column_name = 'event_id' and c.data_type = 'uuid' and t.table_type = 'BASE TABLE' order by c.table_name loop
      for rw in execute format('select ctid::text as ct, to_jsonb(x) as row from public.%I x where event_id = $1', tbl) using cp loop
        begin
          execute format('update public.%I set event_id = $1 where ctid = $2::tid', tbl) using p_keeper, rw.ct;
          v_moved := jsonb_set(v_moved, '{rows}', (v_moved->'rows') || jsonb_build_array(jsonb_build_object('t', tbl, 'row', rw.row)));
          n_moved := n_moved + 1;
        exception when unique_violation then
          execute format('delete from public.%I where ctid = $1::tid', tbl) using rw.ct;
          v_moved := jsonb_set(v_moved, '{dropped}', (v_moved->'dropped') || jsonb_build_array(jsonb_build_object('t', tbl, 'row', rw.row)));
          n_drop := n_drop + 1;
        when others then
          -- a link this merge cannot move (a table with its own rule or trigger): it stays on the hidden copy, the group still merges
          n_stuck := n_stuck + 1;
          raise notice 'link in % stays on the copy %: %', tbl, cp, sqlerrm;
        end;
      end loop;
    end loop;
    -- rows that name the copy as their parent (legacy id) now name the keeper
    if kj ? 'parent_legacy_id' and (kj->>'legacy_id') is not null then
      for rw in select e.id from public.events e, he_private.event_merges m where m.merged_id = cp and e.parent_legacy_id = m.snapshot->>'legacy_id' and e.id <> p_keeper loop
        update public.events set parent_legacy_id = kj->>'legacy_id' where id = rw.id;
        v_moved := jsonb_set(v_moved, '{parents}', (v_moved->'parents') || jsonb_build_array(jsonb_build_object('id', rw.id, 'old', (select snapshot->>'legacy_id' from he_private.event_merges where merged_id = cp))));
      end loop;
    end if;
    update he_private.event_merges set moved = v_moved where merged_id = cp;
  end loop;

  return format('merged %s into %s (filled %s field(s), moved %s link(s), dropped %s duplicate link(s)%s)', array_to_string(p_copies, ','), p_keeper,
                (select count(*) from jsonb_object_keys(patch)), n_moved, n_drop, case when n_stuck > 0 then format(', %s link(s) left on the copy', n_stuck) else '' end);
end $$;
revoke all on function he_private.merge_duplicate_events(uuid, uuid[], jsonb, jsonb, text) from public, anon, authenticated;

-- one group; a failure rolls that group back and the run goes on
create or replace function he_private.merge_group_safe(p_keeper uuid, p_copies uuid[], p_guards jsonb, p_fp jsonb, p_batch text, p_label text)
returns void language plpgsql security definer set search_path = public, he_private, pg_temp as $$
declare r text; v_state text; v_tbl text; v_con text; v_ctx text;
begin
  r := he_private.merge_duplicate_events(p_keeper, p_copies, p_guards, p_fp, p_batch);
  insert into he_private.event_merge_runs (batch, label, result) values (p_batch, p_label, r);
  raise notice '% -> %', p_label, r;
exception when others then
  -- keep what went wrong: the error code, the table / constraint it names, and where in the merge it happened
  get stacked diagnostics v_state = returned_sqlstate, v_tbl = table_name, v_con = constraint_name, v_ctx = pg_exception_context;
  r := 'FAILED, group left unchanged: ' || sqlerrm || ' [' || v_state || coalesce(', table ' || nullif(v_tbl, ''), '') || coalesce(', constraint ' || nullif(v_con, ''), '')
       || '] at ' || left(regexp_replace(coalesce(v_ctx, ''), '\s+', ' ', 'g'), 160);
  insert into he_private.event_merge_runs (batch, label, result) values (p_batch, p_label, r);
  raise notice '% -> %', p_label, r;
end $$;
revoke all on function he_private.merge_group_safe(uuid, uuid[], jsonb, jsonb, text, text) from public, anon, authenticated;

-- After a merge: clear listed columns on the keeper (e.g. start_time when the flyer prints none). The old values
-- are added to filled on every merge row for this keeper so undo puts them back. Copies already keep their own
-- times in snapshot. Idempotent: a second run reports "already cleared".
create or replace function he_private.clear_keeper_fields(p_keeper uuid, p_fields text[], p_batch text, p_label text default null)
returns text language plpgsql security definer set search_path = public, he_private, pg_temp as $$
declare kj jsonb; patch jsonb := '{}'; add jsonb := '{}'; key text; cols text; rcols text; r text;
begin
  if not exists (select 1 from he_private.event_merges where keeper_id = p_keeper and batch = p_batch and undone_at is null) then
    r := 'skipped: keeper was not merged in this batch';
    insert into he_private.event_merge_runs (batch, label, result) values (p_batch, coalesce(p_label, 'clear ' || p_keeper::text), r);
    return r;
  end if;
  select to_jsonb(e) into kj from public.events e where e.id = p_keeper;
  if kj is null then
    r := 'skipped: keeper no longer exists';
    insert into he_private.event_merge_runs (batch, label, result) values (p_batch, coalesce(p_label, 'clear ' || p_keeper::text), r);
    return r;
  end if;
  foreach key in array p_fields loop
    continue when not (kj ? key);
    continue when he_private.he_val_empty(kj->key);
    patch := patch || jsonb_build_object(key, 'null'::jsonb);
    add := add || jsonb_build_object(key, jsonb_build_object('old', kj->key, 'new', null));
  end loop;
  if patch = '{}'::jsonb then
    r := 'already cleared';
    insert into he_private.event_merge_runs (batch, label, result) values (p_batch, coalesce(p_label, 'clear ' || p_keeper::text), r);
    return r;
  end if;
  select string_agg(quote_ident(k), ', '), string_agg('r.' || quote_ident(k), ', ') into cols, rcols from jsonb_object_keys(patch) k;
  execute format('update public.events e set (%s) = (select %s from jsonb_populate_record(null::public.events, $1) r) where e.id = $2', cols, rcols) using patch, p_keeper;
  update he_private.event_merges set filled = coalesce(filled, '{}') || add
   where keeper_id = p_keeper and batch = p_batch and undone_at is null;
  r := format('cleared %s on %s', (select string_agg(k, ', ') from jsonb_object_keys(add) k), p_keeper);
  insert into he_private.event_merge_runs (batch, label, result) values (p_batch, coalesce(p_label, 'clear ' || p_keeper::text), r);
  return r;
end $$;
revoke all on function he_private.clear_keeper_fields(uuid, text[], text, text) from public, anon, authenticated;

-- ───────── the groups ─────────
insert into he_private.event_merge_runs (batch, label, result) values ('legacy-dup-2026-12', '--start--', 'run started');
select he_private.merge_group_safe('0d19629c-1935-4986-badf-a31f5a13b60c'::uuid, array['27fd8235-78ba-4e2e-9a81-13b006b6732a']::uuid[], '{"0d19629c-1935-4986-badf-a31f5a13b60c": "237f1f5daae223eb3f6f42a2d9f31442", "27fd8235-78ba-4e2e-9a81-13b006b6732a": "6783cf66f603285c3d2b71509b3d755b"}'::jsonb, '{"flyer_hash": "e9c796aa0eaa0cb890c6e9b88d4bab796646c957f81e2bc35b589fd640f46631", "flyer_phash": "1d3d651d5b1c2161", "flyer_width": 1440, "flyer_height": 1800, "flyer_bytes": 522441, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2024-01-20 Life of a Capricorn - Champagne Poppin Birthday Ce');
select he_private.merge_group_safe('12aabf4d-a7ea-4a56-ac5a-2c3b27906b9e'::uuid, array['6bf8f489-a917-46e3-9088-51d48aa5177b']::uuid[], '{"12aabf4d-a7ea-4a56-ac5a-2c3b27906b9e": "687a2cd4d18075de64050bbba1b508ee", "6bf8f489-a917-46e3-9088-51d48aa5177b": "f425d487186f59cb59bf9bbfe0779730"}'::jsonb, '{"flyer_hash": "4971e2d9b9a75392f24610cb62d273706872c5ba892b88ba11d7a5db6ebc620d", "flyer_phash": "ae6ad2b292989c7b", "flyer_width": 512, "flyer_height": 640, "flyer_bytes": 157171, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2024-03-09 GIANTS 2.0 - Tables and Bottles Edition');
select he_private.merge_group_safe('d6de6834-3bb8-4dcb-ab5d-93674b7bffb1'::uuid, array['28ac08f2-97f5-4648-b8c0-d7b2b1c68ac2']::uuid[], '{"d6de6834-3bb8-4dcb-ab5d-93674b7bffb1": "d83678bafb554f8dd6959b2c4f736264", "28ac08f2-97f5-4648-b8c0-d7b2b1c68ac2": "45c2a4958ee85590d18553140c396525"}'::jsonb, '{"flyer_hash": "eb2b48345fda55aa3971f7bf734beb3e414570585708a9139b7aebaa904b01be", "flyer_phash": "fa9090b2cfc7982d", "flyer_width": 585, "flyer_height": 885, "flyer_bytes": 261319, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2024-03-30 Return of the Aries Takeova');
select he_private.merge_group_safe('b291c675-c5d4-4638-bde0-e62e41465810'::uuid, array['19933af8-cb53-499d-bc29-8faa13739c26']::uuid[], '{"b291c675-c5d4-4638-bde0-e62e41465810": "b46c0535e88a13e181066e9f3f57c29c", "19933af8-cb53-499d-bc29-8faa13739c26": "4b75dc965cafcc56e544be55d97c1f52"}'::jsonb, '{"flyer_hash": "a5b9b42832628198af07e9e42bd85763d8b8b39154222265dad8d774e691e468", "flyer_phash": "5d666ffbc94c5460", "flyer_width": 1200, "flyer_height": 1800, "flyer_bytes": 356248, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2024-04-13 Brownin''s Birthday Party');
select he_private.merge_group_safe('a3471c11-8cc5-4f62-9d14-660f58704403'::uuid, array['6abecaa0-097f-4dd9-9ded-d092472f90a8']::uuid[], '{"a3471c11-8cc5-4f62-9d14-660f58704403": "8d2a367946c4f04814e5311981909e75", "6abecaa0-097f-4dd9-9ded-d092472f90a8": "cc046b893de0002b01f54ba4988394d4"}'::jsonb, '{"flyer_hash": "89f0df98f760d03211a3d86e3af5530477af53d731374c2f8e759537ae53f650", "flyer_phash": "47464cd39f2f1316", "flyer_width": 1170, "flyer_height": 1770, "flyer_bytes": 265372, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2024-04-27 Women in Black');
select he_private.merge_group_safe('c600acaf-0564-45e5-b746-97527546bd8b'::uuid, array['ee151300-9bb3-441e-a349-7f48a95bcf25']::uuid[], '{"c600acaf-0564-45e5-b746-97527546bd8b": "e7a837cdd8c893b7e9a7a1f9e270b205", "ee151300-9bb3-441e-a349-7f48a95bcf25": "34d03fff496c96c5b1a09dca97972e8d"}'::jsonb, '{"flyer_hash": "424cc16db2b93d6c88aa67022844f88195993b2d060b9bd680e9a6e1d45e7ed9", "flyer_phash": "a390f6f096d6d0c0", "flyer_width": 1057, "flyer_height": 1599, "flyer_bytes": 259795, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2024-05-04 Spring Bash');
select he_private.merge_group_safe('fb5792af-e3f8-4668-9f2e-c598f39c90f5'::uuid, array['a04752e3-b088-4f8b-93dc-ad76ab147f04']::uuid[], '{"fb5792af-e3f8-4668-9f2e-c598f39c90f5": "ab68186589053f86efa8b42dd6c1a391", "a04752e3-b088-4f8b-93dc-ad76ab147f04": "118daae7f2efb988689099c42cd338c2"}'::jsonb, '{"flyer_hash": "bdd83c1c0005e7bc144ff6cd84b3ebf8509dc7725fec4752b2c3da45c0cbaa1f", "flyer_phash": "96676dcc57131354", "flyer_width": 676, "flyer_height": 1000, "flyer_bytes": 233750, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2024-05-25 Afrobeats Dancehall Ride');
select he_private.merge_group_safe('47485dc6-b7c4-411f-b726-c14a8d552b47'::uuid, array['9469a903-bae0-4aff-a2f4-e3841320339b']::uuid[], '{"47485dc6-b7c4-411f-b726-c14a8d552b47": "4eb6d7c05d166b1d0f94ec416d3ae396", "9469a903-bae0-4aff-a2f4-e3841320339b": "ac94dd735ca649a2ba51593085657c99"}'::jsonb, '{"flyer_hash": "5f0c54465d5022afdce7d52eca3aad92d3a2d6245e2d7951f2d1539006c8a9cf", "flyer_phash": "39a8c6dc91950d47", "flyer_width": 1200, "flyer_height": 1500, "flyer_bytes": 541984, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2024-06-22 90s Summer Jam Shorts Edition');
select he_private.merge_group_safe('d9ceaaa9-839f-4921-aac9-b03a78e6fb6b'::uuid, array['7b36ffd7-472d-4e4f-82c2-080279b4909d']::uuid[], '{"d9ceaaa9-839f-4921-aac9-b03a78e6fb6b": "deb0430148c5076ede04c5f2fce85fc4", "7b36ffd7-472d-4e4f-82c2-080279b4909d": "e6468543dd24458d321bbe8004da9fcd"}'::jsonb, '{"flyer_hash": "fa857ad0cb32fc85864cd32f760227b5e636e7934a90f416cb63f9de0b97c052", "flyer_phash": "e6078b2f6d55b7e3", "flyer_width": 1200, "flyer_height": 1500, "flyer_bytes": 361484, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2024-06-29 Afrobeats vs Dancehall');
select he_private.merge_group_safe('f871ad48-fa4f-4c1f-abc3-3ec1fc54b076'::uuid, array['3655100b-cf98-4378-8242-aac20768fe75']::uuid[], '{"f871ad48-fa4f-4c1f-abc3-3ec1fc54b076": "474be59e4d6b60b3e806441a7ed45678", "3655100b-cf98-4378-8242-aac20768fe75": "ed51c11d25f30804ff504f646797377e"}'::jsonb, '{"flyer_hash": "85e4b2812d419ecf6f88df980ca9f6336a1ac3f5e17ca166ad0cca6390b8698f", "flyer_phash": "05072b2b61330f54", "flyer_width": 600, "flyer_height": 900, "flyer_bytes": 386012, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2024-07-04 4th of July After-Party');
select he_private.merge_group_safe('f19ef449-c70f-4d27-83c0-546a9b843574'::uuid, array['8dab3db9-f0b8-4c48-8f8e-05c30617c203']::uuid[], '{"f19ef449-c70f-4d27-83c0-546a9b843574": "21d77cd317d8fa7f5982f4f64edb4256", "8dab3db9-f0b8-4c48-8f8e-05c30617c203": "f6bfc533b62700b301f2da0c86521207"}'::jsonb, '{"flyer_hash": "8039b4b293d0c3ea751e3cf6555f006e05045874f73af64f9bc6815b8ed22662", "flyer_phash": "84140a990d6d25ad", "flyer_width": 645, "flyer_height": 806, "flyer_bytes": 248153, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2024-08-03 DANCEHALL CAAN STALL GLOW EDITION');
select he_private.merge_group_safe('8707d393-3e6c-48ec-94a4-67aeb721d9d7'::uuid, array['faeea2e7-eed3-4e8c-8dac-769e73bf9821']::uuid[], '{"8707d393-3e6c-48ec-94a4-67aeb721d9d7": "01f7a1cfa72b7d3654eb0b72b4cc227d", "faeea2e7-eed3-4e8c-8dac-769e73bf9821": "149a6a93360b035e0b4482f66d322a38"}'::jsonb, '{"flyer_hash": "46854db18a0627331bd124bd19834b09ce3c604abdd087cb4fb3bb5e09c735bd", "flyer_phash": "73333b1716e8d8d5", "flyer_width": 600, "flyer_height": 900, "flyer_bytes": 218435, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2024-09-07 Bright Colors Day Rave After Hours Bashment');
select he_private.merge_group_safe('c61f6d58-9f9b-40e8-93d0-bfc4081e9738'::uuid, array['8a2d409b-6820-4c88-8492-14583888e1c0']::uuid[], '{"c61f6d58-9f9b-40e8-93d0-bfc4081e9738": "72f4db597e0746d3584963024f156028", "8a2d409b-6820-4c88-8492-14583888e1c0": "7a6269abe5587f1eaa2d169a0d28d62e"}'::jsonb, '{"flyer_hash": "26351eb5912d0f2badee37eddaec590b039551e24a25ca2d4912d51eb1f44a43", "flyer_phash": "3363291b9b2b0604", "flyer_width": 600, "flyer_height": 675, "flyer_bytes": 150758, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2024-12-28 Midnight in Lagos');
select he_private.merge_group_safe('d47c045a-55f8-4260-a35e-309a44a9eaef'::uuid, array['16202d3d-7aeb-4510-82e5-8e671ac4a6d8']::uuid[], '{"d47c045a-55f8-4260-a35e-309a44a9eaef": "63cb78af52b1bcc3c32fcfd6020471be", "16202d3d-7aeb-4510-82e5-8e671ac4a6d8": "f06375a668ed2e9d403c44ba9558159e"}'::jsonb, '{"flyer_hash": "6b76f2ce0b1ed8104cc8d1abe26c7360618f2bb82aaa3a3536cfbd5c2cd76a48", "flyer_phash": "2723b233191f2b16", "flyer_width": 1200, "flyer_height": 1500, "flyer_bytes": 348992, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2024-12-30 PRE-NYE BEST OF 2024');
select he_private.merge_group_safe('16176de1-2532-44ae-9ff8-787628809365'::uuid, array['3c07957b-3dd2-4f0d-a041-aa9a7d5cc31a']::uuid[], '{"16176de1-2532-44ae-9ff8-787628809365": "5927319835c5244ec58c89b3aa52c28a", "3c07957b-3dd2-4f0d-a041-aa9a7d5cc31a": "ca9718a4ecf19f194c7213a542ad53b5"}'::jsonb, '{"flyer_hash": "a11673a81a2d70cbeed83058778f607e0e9de8929d910dffb9400b09a674ac45", "flyer_phash": "13460d3b37654d0f", "flyer_width": 1200, "flyer_height": 1500, "flyer_bytes": 352028, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2025-01-02 Afro Plus Dancehall - New Year Edition');
select he_private.merge_group_safe('c823e27a-2a50-407c-9c2f-fd9f099d6c1e'::uuid, array['fbb61d3d-6a2c-4846-9dbc-99f1efc07c32']::uuid[], '{"c823e27a-2a50-407c-9c2f-fd9f099d6c1e": "1813a5209766008f3114477fe0af6293", "fbb61d3d-6a2c-4846-9dbc-99f1efc07c32": "f58451be1d4b1b70ada2582c0da79b1b"}'::jsonb, '{"flyer_hash": "828005241cff3668c9c5d1ef86062fe863b53f806d9c3b2c5d2872a7f49b4870", "flyer_phash": "fac2f2782e271e1c", "flyer_width": 1200, "flyer_height": 1500, "flyer_bytes": 434998, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2025-01-04 Dancehall Soca');
select he_private.merge_group_safe('c8d1f68f-e116-4007-9ed1-162a4f9ae59d'::uuid, array['af435a84-c049-4ee4-b3d1-c2ef3f6f0d60']::uuid[], '{"c8d1f68f-e116-4007-9ed1-162a4f9ae59d": "1d141ea660331f64836610bfc504d752", "af435a84-c049-4ee4-b3d1-c2ef3f6f0d60": "91273c108910893144f13d02174c713f"}'::jsonb, '{"flyer_hash": "0cdc32b4929d859f49686e917f281e7ccb532682d14783abd22491fac486d47f", "flyer_phash": "9b1b3f3b614e0d0f", "flyer_width": 1200, "flyer_height": 1500, "flyer_bytes": 455264, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2025-02-05 Afro Plus Dancehall - Reggae Month Kickoff');
select he_private.merge_group_safe('1f16a682-e220-4988-a7d3-35431c59c7f3'::uuid, array['d8198252-d431-49dd-97a8-a43b1b7f9232']::uuid[], '{"1f16a682-e220-4988-a7d3-35431c59c7f3": "cc296c7c84f45a67adbaf5eb1e2111bb", "d8198252-d431-49dd-97a8-a43b1b7f9232": "a28c6158d1c5c9a74ef96090154523de"}'::jsonb, '{"flyer_hash": "8ea75c930d1d8aecb83c22a082af81c1293a91533ff6cba08f5700fa4fbe58c3", "flyer_phash": "998d146146434b4b", "flyer_width": 1315, "flyer_height": 1600, "flyer_bytes": 340588, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2025-02-15 Black & Red - Post-Valentine''s Day Affair');
select he_private.merge_group_safe('9a7a79c4-9df9-4a33-9c3f-549033616f92'::uuid, array['fea1abd4-5553-46ba-8939-effb35cde475']::uuid[], '{"9a7a79c4-9df9-4a33-9c3f-549033616f92": "66e324472f7161d6540139a8cb3654d5", "fea1abd4-5553-46ba-8939-effb35cde475": "d33e93a504af29403621345c644ed064"}'::jsonb, '{"flyer_hash": "0c5f191f0451cdd7f5a9afb1af086d20f7f5fa1a399ee2e4ade2b0abf5556d42", "flyer_phash": "0e25b50b48cdac0c", "flyer_width": 600, "flyer_height": 750, "flyer_bytes": 205815, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2025-03-15 Khado Birthday Celebration - Life Ova Hype');
select he_private.merge_group_safe('7abe746a-ddab-4323-a06c-7de21edd0524'::uuid, array['dff295ae-39d0-4eca-9c4e-4f3f970bfce6', '7fa5d69b-ea1c-4a12-acb2-d732d382dc9d']::uuid[], '{"7abe746a-ddab-4323-a06c-7de21edd0524": "20225539b58b62ec8fbc2608c3fde888", "dff295ae-39d0-4eca-9c4e-4f3f970bfce6": "579f692addac3be8101b1669562fa460", "7fa5d69b-ea1c-4a12-acb2-d732d382dc9d": "22776b7d10d995cfdbb5d1c00f1c5fb9"}'::jsonb, '{"flyer_hash": "52934dbde4b116993411e560f5ec964da67b73fc86acb578f78943b1d1304409", "flyer_phash": "f8eab2b2e2eee6f6", "flyer_width": 1200, "flyer_height": 1500, "flyer_bytes": 450980, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2025-03-29 WorldNero Birthday Celebration - Aries Invasion');
select he_private.merge_group_safe('b865805a-a219-4b81-8cd4-8ce9759b9fc1'::uuid, array['a709878e-c29e-46d3-bcf4-9843b87cd8e4']::uuid[], '{"b865805a-a219-4b81-8cd4-8ce9759b9fc1": "9d9ffba6a3a9a127eb4d0e25728bc0a1", "a709878e-c29e-46d3-bcf4-9843b87cd8e4": "4687593d9c73a9afcc95272f2016ab4a"}'::jsonb, '{"flyer_hash": "8e5f70df4d36f23308f42769a598794ad1b269da32bfc9e0e2ea193495badaea", "flyer_phash": "73b61e0d2d339b27", "flyer_width": 1200, "flyer_height": 1500, "flyer_bytes": 413125, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2025-04-03 AFRO Plus Dancehall');
select he_private.merge_group_safe('fc9af901-5070-47a5-ad47-3b2f801668ef'::uuid, array['16bd2bf6-7172-432d-9204-6c90196f5309']::uuid[], '{"fc9af901-5070-47a5-ad47-3b2f801668ef": "3a06d747a0ec1224995a3ab005e210d7", "16bd2bf6-7172-432d-9204-6c90196f5309": "59b3067e38a0b9e26e283dde840da046"}'::jsonb, '{"flyer_hash": "920d6cefae524b07f14ab340bcae9e6b50964a69f784fd94ff5b273c265802ad", "flyer_phash": "4d8ee960604f4e6c", "flyer_width": 1200, "flyer_height": 1500, "flyer_bytes": 444071, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2025-06-21 Good Vybz Only: Shake It To The Max');
select he_private.merge_group_safe('bf688dff-2caa-4b48-8ff5-f2fe2f8941a8'::uuid, array['41596d85-97fe-4bd0-a469-85edc9119aa2']::uuid[], '{"bf688dff-2caa-4b48-8ff5-f2fe2f8941a8": "e10895776b9f4055dfe3c66046cc8dce", "41596d85-97fe-4bd0-a469-85edc9119aa2": "966e84a1f532ef105efe340712684062"}'::jsonb, '{"flyer_hash": "c5ba58a1156ae7c4ed511be9b0cedd0b755ac31bd26004670bafdc8c49f5196e", "flyer_phash": "4919b12c34141ccd", "flyer_width": 1080, "flyer_height": 1350, "flyer_bytes": 387366, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2025-06-27 Stress Free Fridayz');
select he_private.merge_group_safe('69be7e82-226a-4b78-9fc2-5e730c4f3e19'::uuid, array['73eda3e8-79e2-4ba0-8ac0-63d7e7c789e0']::uuid[], '{"69be7e82-226a-4b78-9fc2-5e730c4f3e19": "662c24c03e19c95b98931ed990a3619d", "73eda3e8-79e2-4ba0-8ac0-63d7e7c789e0": "bd2e0ea76b73ced497bd1118dee680f2"}'::jsonb, '{"flyer_hash": "92e7d76f48c7ef79c4f7412870cae9b072d0fc82274a68f9ec6f362f7c39363f", "flyer_phash": "571b0b27eceeb617", "flyer_width": 1144, "flyer_height": 1280, "flyer_bytes": 447682, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2025-06-28 Cancer Bash: The Reset');
select he_private.merge_group_safe('919b1afa-373d-4deb-a696-2a2e0910e822'::uuid, array['61c7ba02-8dc7-4918-aa8c-2b7a33455ed4']::uuid[], '{"919b1afa-373d-4deb-a696-2a2e0910e822": "b0f77eb582a2ef096e6ab887d27323dd", "61c7ba02-8dc7-4918-aa8c-2b7a33455ed4": "033cb8d3b44a72fab38ed6167911c821"}'::jsonb, '{"flyer_hash": "1ce84b6c554192bb9e868e08b474c55a0d70b1ef3aded757a17ab9bf14025397", "flyer_phash": "8d3f1f0d13914d45", "flyer_width": 1200, "flyer_height": 1500, "flyer_bytes": 487879, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2025-07-03 Afro Plus Dancehall');
select he_private.merge_group_safe('99ef8fa3-4881-4b50-8d0d-1f57c6a8b987'::uuid, array['9f664f8e-5986-4938-9051-11ddb1cd18c7']::uuid[], '{"99ef8fa3-4881-4b50-8d0d-1f57c6a8b987": "5986aebbf167a9ac7ab04faf09ef1dfd", "9f664f8e-5986-4938-9051-11ddb1cd18c7": "b18fbeea58d2803aee5b13de0c8500e9"}'::jsonb, '{"flyer_hash": "e9f2ba534a48f0c0a08699dc4760a83c5955707272d4305ace27eed36f5f1401", "flyer_phash": "0c1434199e9e1b3c", "flyer_width": 634, "flyer_height": 900, "flyer_bytes": 660750, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2025-07-04 4th of July @ El Club');
select he_private.merge_group_safe('1d544951-16b6-4c35-bf75-7ae094672774'::uuid, array['d9636c1c-0135-4eb9-af6a-8e31dddfff39']::uuid[], '{"1d544951-16b6-4c35-bf75-7ae094672774": "191e8a70a1f305e5902695f3b2b7eeed", "d9636c1c-0135-4eb9-af6a-8e31dddfff39": "ea4706c1138926e090ee5ee50dcf2d11"}'::jsonb, '{"flyer_hash": "57c00f0b9dd6e6f23af1d24123ab0d5b9b525dce61ac71f5fed83ca0c703f1d4", "flyer_phash": "762b9978c899594d", "flyer_width": 1200, "flyer_height": 1500, "flyer_bytes": 331817, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2025-08-07 Afro Plus Dancehall');
select he_private.merge_group_safe('dd891b5c-f49b-44d7-8c3b-cdf164892924'::uuid, array['dedc4008-31c4-4de1-b360-5b13cd416b78']::uuid[], '{"dd891b5c-f49b-44d7-8c3b-cdf164892924": "6d33302b97b28547846a3a1bf8b26379", "dedc4008-31c4-4de1-b360-5b13cd416b78": "88a1e892d5b6e29cc3540b327a312823"}'::jsonb, '{"flyer_hash": "63bcd0a8bdf3568f12c998eba7cfd26d73276767f9a0dc24f9f6f16f36a12c81", "flyer_phash": "9f3f1f5035234d0d", "flyer_width": 1200, "flyer_height": 1499, "flyer_bytes": 683024, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2025-09-04 Afro Plus Dancehall 3rd Anniversary');
select he_private.merge_group_safe('62cd16cb-d72f-4f5f-9f03-4c28b390df32'::uuid, array['8b9cc30a-c91d-4603-adf6-1b8f128e1f81']::uuid[], '{"62cd16cb-d72f-4f5f-9f03-4c28b390df32": "410a69d73887dd37477b1688f049b3e6", "8b9cc30a-c91d-4603-adf6-1b8f128e1f81": "9b0c0bc5e23260422c8b94107432133e"}'::jsonb, '{"flyer_hash": "ff2f9a2e299a0d273c263f8bb87f09dd17a388ee3e2f24a05268b740426f2ea0", "flyer_phash": "593b3e3e379cb549", "flyer_width": 1080, "flyer_height": 1350, "flyer_bytes": 1588021, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2025-10-11 Bashment Party');
select he_private.merge_group_safe('a6c108ea-ea08-43ac-9545-79fb27a308c5'::uuid, array['c4ed04fa-e757-4669-a6cd-a65218938572']::uuid[], '{"a6c108ea-ea08-43ac-9545-79fb27a308c5": "9c9b4df7063a5b317d4e86545770c4f6", "c4ed04fa-e757-4669-a6cd-a65218938572": "9986011c37e18ac14e5e77fa42e921aa"}'::jsonb, '{"flyer_hash": "d1633838101c50abb6bd0068f8d2e63048563623724c8316feb73e07fcce0e1e", "flyer_phash": "34b0d85a9676460e", "flyer_width": 1200, "flyer_height": 1500, "flyer_bytes": 436774, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2025-11-15 GVO Good Vibes Only');
select he_private.merge_group_safe('f37cacaa-1643-4b62-bc8b-f7a535b6ff2f'::uuid, array['21bee70f-f6d3-44a1-9036-f3292afd8f30']::uuid[], '{"f37cacaa-1643-4b62-bc8b-f7a535b6ff2f": "ab4b7e7354d74a19afcac85808b9a69c", "21bee70f-f6d3-44a1-9036-f3292afd8f30": "95238f89b4ef77f0b531536e53221ff9"}'::jsonb, '{"flyer_hash": "da70b14678328aac0f351443ab441d58ca519926f3ac3718098bacf27d1219d7", "flyer_phash": "27302667367b6525", "flyer_width": 1024, "flyer_height": 1024, "flyer_bytes": 161820, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2025-12-05 The Formal Annual Sneaker Ball');
select he_private.merge_group_safe('fdc40caf-3a30-444d-ac4c-b4940a8d1f99'::uuid, array['f526c9ed-70d9-413f-a31d-305f8a5c0fda']::uuid[], '{"fdc40caf-3a30-444d-ac4c-b4940a8d1f99": "eab929fa04597dcb94a4c75b6eb72c6b", "f526c9ed-70d9-413f-a31d-305f8a5c0fda": "a907159a5ad21f91d47d7ebb9263e070"}'::jsonb, '{"flyer_hash": "a8e221ae2b9356716810c0aefaf190111175d24aebeef467f5e9264e0a784d1d", "flyer_phash": "9bbd7de8b2b1cada", "flyer_width": 695, "flyer_height": 900, "flyer_bytes": 207838, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2026-01-24 New Year Swag');
select he_private.merge_group_safe('bd7bdb3f-1856-43ae-b307-800f781ed6fd'::uuid, array['54161283-a482-48e1-8eca-1b0f546c2492']::uuid[], '{"bd7bdb3f-1856-43ae-b307-800f781ed6fd": "bf722a342894540f79cf38b3065ae7db", "54161283-a482-48e1-8eca-1b0f546c2492": "9bd61a4d2974644f76ab64c91d530b6f"}'::jsonb, '{"flyer_hash": "540ceff3d2a9f81285e836fca48460d03768225c154687ff08dc98732d9ad62e", "flyer_phash": "383b1f0d29636bd9", "flyer_width": 1187, "flyer_height": 1600, "flyer_bytes": 407917, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2026-02-07 PRE Valentine Party');
select he_private.merge_group_safe('1864b139-eebb-4159-85bd-eafd05240b3a'::uuid, array['58f4369c-d1f5-467c-87be-1f05f196d282']::uuid[], '{"1864b139-eebb-4159-85bd-eafd05240b3a": "a68e7ae936be50f3cddc569a9dfb0cfe", "58f4369c-d1f5-467c-87be-1f05f196d282": "be5005e4951b32c64bd115ef1d0d8a3f"}'::jsonb, '{"flyer_hash": "eea22187b2505034cf6ddceae1cb98557b8199632194e618014586517d52c866", "flyer_phash": "1d09090b2d377517", "flyer_width": 1500, "flyer_height": 1875, "flyer_bytes": 691131, "flyer_mime": "image/jpeg", "flyer_fp_version": 1, "flyer_fp_verified": true}'::jsonb, 'legacy-dup-2026-12', '2026-06-27 GOOD VYBZ ONLY THE OFFICIAL CANCER SZN');

-- Flyer prints no start time: clear it on the kept event (undo puts the keeper's old time back).
select he_private.clear_keeper_fields('c8d1f68f-e116-4007-9ed1-162a4f9ae59d'::uuid, array['start_time']::text[] || case when exists (select 1 from information_schema.columns where table_schema='public' and table_name='events' and column_name='starts_at') then array['starts_at']::text[] else '{}'::text[] end, 'legacy-dup-2026-12', 'clear start time: 2025-02-05 Afro Plus Dancehall - Reggae Month Kickoff');
select he_private.clear_keeper_fields('b865805a-a219-4b81-8cd4-8ce9759b9fc1'::uuid, array['start_time']::text[] || case when exists (select 1 from information_schema.columns where table_schema='public' and table_name='events' and column_name='starts_at') then array['starts_at']::text[] else '{}'::text[] end, 'legacy-dup-2026-12', 'clear start time: 2025-04-03 AFRO Plus Dancehall');
select he_private.clear_keeper_fields('1d544951-16b6-4c35-bf75-7ae094672774'::uuid, array['start_time']::text[] || case when exists (select 1 from information_schema.columns where table_schema='public' and table_name='events' and column_name='starts_at') then array['starts_at']::text[] else '{}'::text[] end, 'legacy-dup-2026-12', 'clear start time: 2025-08-07 Afro Plus Dancehall');

select label, result from he_private.event_merge_runs where batch = 'legacy-dup-2026-12' and id > coalesce((select max(id) from he_private.event_merge_runs where batch = 'legacy-dup-2026-12' and label = '--start--'), 0) order by id;
