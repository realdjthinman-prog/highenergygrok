-- UNDO the legacy duplicate merge
-- Generated 2026-12-05 from the live rows (read only). Paste the whole file in the Supabase SQL editor and Run.
-- Brings back every hidden copy, gives its links back, puts the kept events' filled fields back. Change the last line to undo only one batch or one copy.
-- Safe to run twice: groups that are already merged, or whose rows changed since the plan was made, are skipped.
-- Nothing is deleted: copies are hidden (and marked removed when that column exists), and he_private.event_merges keeps a
-- snapshot of every row so legacy_duplicate_merge_undo.sql can bring them back. Old /e/<id> links redirect to the kept event.
do $$ begin if to_regclass('he_private.event_merges') is null then raise exception 'nothing was merged (he_private.event_merges does not exist)'; end if; end $$;
-- Undo: brings back the hidden copies, gives their links back and puts the keeper's filled fields back.
-- p_batch null = every merge that is not undone yet; p_merged_id = just that copy. Safe to run twice (a second run does nothing).
create or replace function he_private.undo_event_merges(p_batch text default null, p_merged_id uuid default null) returns text
language plpgsql security definer set search_path = public, he_private, pg_temp as $$
declare
  m record; kj jsonb; f record; el jsonb; rw record; patch jsonb; cols text; rcols text; hide_keys text[]; undone int := 0; back int := 0; reins int := 0; kept int := 0;
begin
  perform set_config('timezone', 'UTC', true);
  for m in select * from he_private.event_merges
            where undone_at is null and (p_batch is null or batch = p_batch) and (p_merged_id is null or merged_id = p_merged_id)
            order by merged_at desc, merged_id loop
    -- 1. keeper: put back each filled column, unless somebody has edited it since
    select to_jsonb(e) into kj from public.events e where e.id = m.keeper_id;
    if kj is not null then
      patch := '{}';
      for f in select key, value from jsonb_each(m.filled) loop
        if kj->f.key = f.value->'new' then patch := patch || jsonb_build_object(f.key, f.value->'old'); else kept := kept + 1; end if;
      end loop;
      if patch <> '{}'::jsonb then
        select string_agg(quote_ident(k), ', '), string_agg('r.' || quote_ident(k), ', ') into cols, rcols from jsonb_object_keys(patch) k;
        execute format('update public.events e set (%s) = (select %s from jsonb_populate_record(null::public.events, $1) r) where e.id = $2', cols, rcols) using patch, m.keeper_id;
      end if;
    end if;
    -- 2. give the links back (matched on the exact row as it was after the move)
    for el in select * from jsonb_array_elements(m.moved->'rows') loop
      execute format('update public.%I set event_id = $1 where ctid = (select ctid from public.%I x where to_jsonb(x) = $2 limit 1)', el->>'t', el->>'t')
        using m.merged_id, (el->'row') || jsonb_build_object('event_id', m.keeper_id);
      back := back + 1;
    end loop;
    for el in select * from jsonb_array_elements(m.moved->'dropped') loop
      begin
        execute format('insert into public.%I select * from jsonb_populate_record(null::public.%I, $1)', el->>'t', el->>'t') using el->'row';
        reins := reins + 1;
      exception when unique_violation then null; end;
    end loop;
    for el in select * from jsonb_array_elements(m.moved->'parents') loop
      update public.events set parent_legacy_id = el->>'old' where id = (el->>'id')::uuid and parent_legacy_id = m.keeper_snapshot->>'legacy_id';
    end loop;
    -- 3. un-hide the copy exactly as it was
    hide_keys := array(select k from unnest(array['is_hidden','hidden_reason','hidden_at','hidden_batch','status','status_before_removed','hidden_before_removed','removed_at','removed_by']) k where m.snapshot ? k);
    patch := (select coalesce(jsonb_object_agg(k, m.snapshot->k), '{}') from unnest(hide_keys) k);
    select string_agg(quote_ident(k), ', '), string_agg('r.' || quote_ident(k), ', ') into cols, rcols from jsonb_object_keys(patch) k;
    if cols is not null then
      execute format('update public.events e set (%s) = (select %s from jsonb_populate_record(null::public.events, $1) r) where e.id = $2', cols, rcols) using patch, m.merged_id;
    end if;
    update he_private.event_merges set undone_at = now() where merged_id = m.merged_id;
    undone := undone + 1;
  end loop;
  return format('undone %s merge(s): %s link(s) given back, %s duplicate link(s) re-created%s', undone, back, reins,
                case when kept > 0 then format('; %s filled field(s) left as they are because they were edited after the merge', kept) else '' end);
end $$;
revoke all on function he_private.undo_event_merges(text, uuid) from public, anon, authenticated;

-- every merge (both files):
select he_private.undo_event_merges();
-- only the optional start-time groups:  select he_private.undo_event_merges('legacy-dup-2026-12-check');
-- one copy:  select he_private.undo_event_merges(null, '<merged id>');
