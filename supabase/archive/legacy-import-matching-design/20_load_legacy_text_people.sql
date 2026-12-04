-- RETIRED / DO NOT RUN (belongs to the retired matching design; see supabase/archive/README.md).
-- Legacy import, part 2 (OPTIONAL, run after part 1): turn the free-text events.promoter / events.performers / events.hosts
-- of events that already exist into people + event_people.
--   * names are split on , & / + x feat. b2b ; | newline (legacy.split_names). A whole string that is already a known
--     person/act is kept whole ("Earth, Wind & Fire" only survives if it already exists in people).
--   * each DISTINCT name is resolved once with match_person(): link at >= 0.85 (or a single role-compatible candidate),
--     otherwise create an UNVERIFIED person (source 'legacy_text'). Ties (two equally good people) link to the best one and
--     are logged in legacy.text_review; a weak wrong-role candidate creates a new person and is logged too.
-- Idempotent (ON CONFLICT DO NOTHING / names found again by exact match). One transaction.
begin;
set local search_path = public, extensions;

-- 1. every raw string with its position
create temporary table _raw on commit drop as
select e.id as event_id, coalesce(to_jsonb(e)->>'legacy_id', e.id::text) as event_ref, s.role, i.idx, i.raw
  from public.events e
  cross join (values ('promoter', 'promoter'), ('performers', 'entertainer'), ('hosts', 'host')) s(src, role)
  cross join lateral (
    select case
      when to_jsonb(e)->s.src is null or to_jsonb(e)->s.src = 'null'::jsonb then '[]'::jsonb
      when jsonb_typeof(to_jsonb(e)->s.src) = 'array' then to_jsonb(e)->s.src
      when jsonb_typeof(to_jsonb(e)->s.src) = 'string' and (to_jsonb(e)->>s.src) ~ '^\s*\[' and legacy.try_jsonb(to_jsonb(e)->>s.src) is not null
           then legacy.try_jsonb(to_jsonb(e)->>s.src)
      else jsonb_build_array(to_jsonb(e)->s.src) end as arr) a
  cross join lateral (
    select x.ord as idx, case when jsonb_typeof(x.val) = 'object' then coalesce(x.val->>'name', x.val->>'title') else x.val #>> '{}' end as raw
      from jsonb_array_elements(a.arr) with ordinality x(val, ord)) i
 where nullif(btrim(i.raw), '') is not null;

create index on _raw (role, raw);

-- 2. distinct raw strings -> names (whole string kept only if it is already a known person/act)
create temporary table _strings on commit drop as
select d.role, d.raw, case
         when d.raw ~* '(,|&|/|;|\||\+|\n| x | and | feat\.? | ft\.? | featuring | b2b | vs\.? | w/ | with | presents? )'
              and (w.mm->>'score')::numeric >= 0.999 and w.mm->>'decision' in ('link', 'choose')
           then array[d.raw] else legacy.split_names(d.raw) end as parts
  from (select distinct role, raw from _raw) d
  cross join lateral (select case when d.raw ~* '(,|&|/|;|\||\+|\n| x | and | feat\.? | ft\.? | featuring | b2b | vs\.? | w/ | with | presents? )'
                                  then public.match_person(d.raw, d.role) end as mm) w;
create index on _strings (role, raw);

-- 3. one row per distinct (role, name)
create temporary table _ents on commit drop as
select role, nn, (array_agg(nm order by cnt desc, nm))[1] as nm, null::uuid as person_id, null::numeric as score, null::text as how
  from (select s.role, public.normalize_name(p.nm) as nn, p.nm, count(*) over (partition by s.role, p.nm) as cnt
          from _strings s cross join lateral unnest(s.parts) p(nm)) q
 where nn is not null group by role, nn;

create index on _ents (role, nn);
analyze _ents;

-- 4. resolve each distinct name once
do $$
declare r record; m jsonb; pid uuid; v_how text; n_link int := 0; n_new int := 0; n_review int := 0;
begin
  for r in select role, nn, nm from _ents order by role, nn loop
    m := public.match_person(r.nm, r.role); pid := null;
    if m->>'decision' = 'link' or (m->>'decision' = 'choose' and nullif(m->>'default', '') is not null) then
      pid := coalesce((m->>'person_id')::uuid, (m->>'default')::uuid); v_how := 'linked'; n_link := n_link + 1;
      if m->>'decision' = 'choose' then
        insert into legacy.text_review (event_ref, role, raw_name, best_candidate, candidates)
          select null, r.role, r.nm, pid, m->'options' where not exists (select 1 from legacy.text_review t where t.role = r.role and t.raw_name = r.nm); n_review := n_review + 1;
      end if;
    else
      if m->>'decision' = 'choose' then
        insert into legacy.text_review (event_ref, role, raw_name, best_candidate, candidates)
          select null, r.role, r.nm, null, m->'options' where not exists (select 1 from legacy.text_review t where t.role = r.role and t.raw_name = r.nm); n_review := n_review + 1;
      end if;
      insert into public.people (name, roles, verified, source, legacy_id)
      values (r.nm, array[r.role], false, 'legacy_text', 'text:' || r.nn)
      on conflict (legacy_id) do update set updated_at = now()
      returning id into pid;
      v_how := 'created'; n_new := n_new + 1;
    end if;
    update _ents set person_id = pid, score = (m->>'score')::numeric, how = v_how where role = r.role and nn = r.nn;
    update public.people p set roles = (select array_agg(distinct x) from unnest(p.roles || r.role) x),
           aliases = case when public.normalize_name(r.nm) is distinct from p.normalized_name then p.aliases || r.nm else p.aliases end
     where p.id = pid;
  end loop;
  raise notice 'distinct names: linked to existing %, created new %, logged for review %', n_link, n_new, n_review;
end $$;

-- 5. event_people, billing order = position in the text
insert into public.event_people (event_id, person_id, role, billing_order, flyer_name, source, confidence)
select event_id, person_id, role, row_number() over (partition by event_id, role order by idx, pos), nm, 'legacy_text',
       case when how = 'linked' then score end
  from (select r.event_id, r.role, r.idx, p.pos, p.nm, en.person_id, en.score, en.how
          from _raw r join _strings s on s.role = r.role and s.raw = r.raw
          cross join lateral unnest(s.parts) with ordinality p(nm, pos)
          join _ents en on en.role = r.role and en.nn = public.normalize_name(p.nm)) q
on conflict (event_id, person_id, role) do nothing;

commit;
select count(*) as people_created_from_text from public.people where source = 'legacy_text';
select count(*) as event_people_from_text from public.event_people where source = 'legacy_text';
select count(*) as names_logged_for_human_review from legacy.text_review;
