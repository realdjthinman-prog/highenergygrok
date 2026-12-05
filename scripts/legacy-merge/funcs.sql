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
