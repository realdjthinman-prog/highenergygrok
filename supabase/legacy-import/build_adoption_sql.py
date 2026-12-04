#!/usr/bin/env python3
"""Single source for the live-event adoption plan used by 14_precheck, 14b_unmatched_preview and 15_load_legacy_events.

The plan is plain SQL (no helper functions, no psql meta-commands) so the same text works inline in the Supabase SQL editor
and inside legacy.plan_event_adoptions(). Edit it here, then run:  python3 build_adoption_sql.py
It rewrites the text between the BEGIN/END GENERATED markers in the three SQL files.
"""
import pathlib, re

HERE = pathlib.Path(__file__).parent

NT = lambda x: f"nullif(btrim(regexp_replace(lower(coalesce({x}, '')), '[^[:alnum:]]+', ' ', 'g')), '')"
FK = lambda x: f"nullif(lower(regexp_replace(regexp_replace(coalesce({x}, ''), '[?#].*$', ''), '^.*/', '')), '')"

COLS = ("dump_id, row_no, dump_title, dump_date, dump_slug, dump_flyer, live_id, live_slug, live_title, live_date, live_flyer, plan, reason, detail")


def hit(name, plan, reason, from_clause, detail="null::text"):
    return f"""{name} as (
  select d.dump_id, d.row_no, d.title as dump_title, d.dt as dump_date, d.slug as dump_slug, d.flyer_raw as dump_flyer,
         e.live_id, e.slug as live_slug, e.title as live_title, e.dt as live_date, e.flyer_url as live_flyer,
         '{plan}'::text as plan, '{reason}'::text as reason, {detail} as detail
    {from_clause}
)"""


def unique_tier(tag, plan, reason, cond, prev_taken):
    """Every pair that satisfies cond among still-free rows; adopt only pairs that are unique on BOTH sides."""
    cand = f"""{tag}_cand as (
  select d.dump_id, l.live_id, d.row_no,
         count(*) over (partition by d.dump_id) as n_l,
         count(*) over (partition by l.live_id) as n_d
    from dump d
    join live l on l.legacy_id is null and ({cond})
   where not exists (select 1 from {prev_taken} t where t.dump_id = d.dump_id)
     and not exists (select 1 from {prev_taken} t where t.live_id = l.live_id)
)"""
    h = hit(f"{tag}_hit", plan, reason, f"""from {tag}_cand c
    join dump d on d.dump_id = c.dump_id
    join live e on e.live_id = c.live_id
   where c.n_l = 1 and c.n_d = 1""")
    tk = f"""{tag}_taken as (
  select dump_id, live_id from {prev_taken}
  union all select dump_id, live_id from {tag}_hit
)"""
    return [cand, h, tk], f"{tag}_taken", f"{tag}_hit"


def ranked_tier(tag, plan, reason, cond, partition_d, partition_l, prev_taken):
    """Interchangeable twins (same key on both sides): pair them in a stable order, k-th with k-th."""
    cand = f"""{tag}_keys as (
  select d.dump_id, l.live_id, d.row_no,
         row_number() over (partition by {partition_d} order by d.row_no, d.dump_id) as rd,
         row_number() over (partition by {partition_l} order by l.live_id) as rl
    from dump d
    join live l on l.legacy_id is null and ({cond})
   where not exists (select 1 from {prev_taken} t where t.dump_id = d.dump_id)
     and not exists (select 1 from {prev_taken} t where t.live_id = l.live_id)
)"""
    h = hit(f"{tag}_hit", plan, reason, f"""from {tag}_keys c
    join dump d on d.dump_id = c.dump_id
    join live e on e.live_id = c.live_id
   where c.rd = c.rl""")
    tk = f"""{tag}_taken as (
  select dump_id, live_id from {prev_taken}
  union all select dump_id, live_id from {tag}_hit
)"""
    return [cand, h, tk], f"{tag}_taken", f"{tag}_hit"


def build():
    parts = []
    parts.append(f"""dump as (
  select r.row_no,
         legacy.pick(r.data, array['id']) as dump_id,
         legacy.pick(r.data, array['title']) as title,
         {NT("legacy.pick(r.data, array['title'])")} as ntitle,
         case when left(legacy.pick(r.data, array['date','event_date']), 10) ~ '^\\d{{4}}-\\d{{2}}-\\d{{2}}'
              then left(legacy.pick(r.data, array['date','event_date']), 10)::date end as dt,
         legacy.pick(r.data, array['slug']) as slug,
         legacy.pick(r.data, array['flyer_url']) as flyer_raw,
         legacy.normalize_flyer_url(legacy.pick(r.data, array['flyer_url'])) as flyer_norm,
         {FK("coalesce(legacy.normalize_flyer_url(legacy.pick(r.data, array['flyer_url'])), legacy.pick(r.data, array['flyer_url']))")} as fkey
    from legacy.raw r
   where r.tbl = 'events' and legacy.pick(r.data, array['id']) is not null
)""")
    parts.append(f"""live as (
  select e.id::text as live_id, e.legacy_id, e.title,
         {NT("e.title")} as ntitle,
         e.event_date::date as dt, e.slug, e.flyer_url,
         legacy.normalize_flyer_url(e.flyer_url) as flyer_norm,
         {FK("coalesce(legacy.normalize_flyer_url(e.flyer_url), e.flyer_url)")} as fkey
    from public.events e
)""")
    hits = []
    # T0: already imported (legacy_id set)
    parts.append("""already as (
  select d.dump_id, d.row_no, d.title as dump_title, d.dt as dump_date, d.slug as dump_slug, d.flyer_raw as dump_flyer,
         e.live_id, e.slug as live_slug, e.title as live_title, e.dt as live_date, e.flyer_url as live_flyer,
         'already_imported'::text as plan, 'legacy_id already set'::text as reason, null::text as detail
    from dump d
    join live e on e.legacy_id = d.dump_id
)""")
    hits.append("already")
    # T1: slug. A slug that is unique in the dump is trusted. A slug shared by several dump events is only used for the
    # dump event whose normalized title + date also match the live row (the others fall through to the title/date tiers),
    # so duplicate-slug groups can not get cross-paired.
    parts.append("""slug_pairs as (
  select d.dump_id, d.row_no, e.live_id,
         count(*) over (partition by d.slug) as n_dump_slug,
         (d.ntitle is not distinct from e.ntitle and d.dt is not distinct from e.dt) as same_td
    from dump d
    join live e on e.slug is not null and d.slug is not null and e.slug = d.slug and e.legacy_id is null
   where not exists (select 1 from already a where a.dump_id = d.dump_id)
)""")
    parts.append("""slug_cand as (
  select sp.dump_id, sp.live_id, sp.row_no,
         row_number() over (partition by sp.live_id order by sp.same_td desc, sp.row_no, sp.dump_id) as rn_live,
         row_number() over (partition by sp.dump_id order by sp.same_td desc, sp.live_id) as rn_dump
    from slug_pairs sp
   where sp.n_dump_slug = 1 or sp.same_td
)""")
    parts.append(hit("slug_hit", "adopt_by_slug", "matched_existing_by_slug", """from slug_cand s
    join dump d on d.dump_id = s.dump_id
    join live e on e.live_id = s.live_id
   where s.rn_live = 1 and s.rn_dump = 1"""))
    parts.append("""taken as (
  select dump_id, live_id from already
  union all select dump_id, live_id from slug_hit
)""")
    hits.append("slug_hit")
    prev = "taken"

    tiers = []
    t, prev, h = unique_tier("td", "adopt_by_title_date", "matched_existing_by_title_date",
                             "d.ntitle is not null and d.dt is not null and l.ntitle = d.ntitle and l.dt = d.dt", prev)
    tiers += t; hits.append(h)
    t, prev, h = unique_tier("fly", "adopt_by_title_date_flyer", "matched_existing_by_title_date_flyer",
                             "d.ntitle is not null and d.dt is not null and l.ntitle = d.ntitle and l.dt = d.dt "
                             "and ((d.fkey is not null and d.fkey = l.fkey) or (d.flyer_norm is not null and d.flyer_norm = l.flyer_norm))", prev)
    tiers += t; hits.append(h)
    t, prev, h = ranked_tier("tied", "adopt_by_title_date_tied", "matched_existing_by_title_date_tied",
                             "d.ntitle is not null and d.dt is not null and l.ntitle = d.ntitle and l.dt = d.dt and d.fkey is not null and d.fkey = l.fkey",
                             "d.ntitle, d.dt, coalesce(d.fkey, '')", "l.ntitle, l.dt, coalesce(l.fkey, '')", prev)
    tiers += t; hits.append(h)
    t, prev, h = ranked_tier("tied2", "adopt_by_title_date_tied", "matched_existing_by_title_date_tied",
                             "d.ntitle is not null and d.dt is not null and l.ntitle = d.ntitle and l.dt = d.dt and d.fkey is null and l.fkey is null",
                             "d.ntitle, d.dt", "l.ntitle, l.dt", prev)
    tiers += t; hits.append(h)
    # NEW tiers for live data that is a little off from the dump
    t, prev, h = unique_tier("near", "adopt_by_near_date", "matched_existing_by_title_near_date",
                             "d.ntitle is not null and d.dt is not null and l.dt is not null and l.ntitle = d.ntitle and abs(d.dt - l.dt) <= 3", prev)
    tiers += t; hits.append(h)
    t, prev, h = unique_tier("flydt", "adopt_by_near_date", "matched_existing_by_flyer_near_date",
                             "d.fkey is not null and d.fkey = l.fkey and d.dt is not null and l.dt is not null and abs(d.dt - l.dt) <= 3", prev)
    tiers += t; hits.append(h)
    parts += tiers
    # last tier: fuzzy. Equal and small leftovers on both sides are paired best-score-first (title trigram similarity,
    # nearest date, same flyer, and at least some title similarity or the same flyer file). Unequal leftovers only pair when the evidence is strong (score >= 0.6).
    parts.append(f"""left_d as (select d.* from dump d where not exists (select 1 from {prev} t where t.dump_id = d.dump_id))""")
    parts.append(f"""left_l as (select l.* from live l where l.legacy_id is null and not exists (select 1 from {prev} t where t.live_id = l.live_id))""")
    parts.append("""fz_cnt as (select (select count(*) from left_d) as nd, (select count(*) from left_l) as nl)""")
    parts.append("""fz_pairs as (
  select d.dump_id, d.row_no, l.live_id,
         coalesce(similarity(coalesce(d.ntitle, ''), coalesce(l.ntitle, '')), 0)::numeric as sim,
         case when d.dt is null or l.dt is null then null else d.dt - l.dt end as days,
         (d.fkey is not null and d.fkey = l.fkey) as fly_eq,
         round((0.6 * coalesce(similarity(coalesce(d.ntitle, ''), coalesce(l.ntitle, '')), 0)
              + 0.25 * case when d.dt is null or l.dt is null then 0 else greatest(0, 1 - abs(d.dt - l.dt)::numeric / 30) end
              + 0.15 * case when d.fkey is not null and d.fkey = l.fkey then 1 else 0 end)::numeric, 4) as score
    from left_d d cross join left_l l cross join fz_cnt c
   where c.nd <= 25 and c.nl <= 25
)""")
    parts.append("""fz_ok as (
  select p.* from fz_pairs p cross join fz_cnt c
   where p.score >= case when c.nd = c.nl then 0.15 else 0.6 end
     and (p.sim >= 0.2 or p.fly_eq)   -- never pair on date alone: needs some title similarity or the same flyer file
)""")
    parts.append("""fz_greedy as (
  select 1 as step, p.dump_id, p.live_id, p.score, p.sim, p.days, array[p.dump_id] as td, array[p.live_id] as tl
    from (select * from fz_ok order by score desc, row_no, dump_id, live_id limit 1) p
  union all
  select g.step + 1, n.dump_id, n.live_id, n.score, n.sim, n.days, g.td || n.dump_id, g.tl || n.live_id
    from fz_greedy g
    cross join lateral (
      select p.* from fz_ok p
       where p.dump_id <> all (g.td) and p.live_id <> all (g.tl)
       order by p.score desc, p.row_no, p.dump_id, p.live_id limit 1) n
)""")
    parts.append(hit("fz_hit", "adopt_by_fuzzy", "matched_existing_by_fuzzy_title_date", """from fz_greedy g
    join dump d on d.dump_id = g.dump_id
    join live e on e.live_id = g.live_id""",
                     detail="('score=' || g.score || ' sim=' || round(g.sim, 3) || ' days=' || coalesce(g.days::text, '?'))"))
    hits.append("fz_hit")
    # final plan
    sel = "\n  union all ".join(f"select {COLS} from {h}" for h in hits)
    parts.append(f"""plan as (
  {sel}
  union all
  select d.dump_id, d.row_no, d.title, d.dt, d.slug, d.flyer_raw, null::text, null::text, null::text, null::date, null::text,
         'will_insert'::text, 'no_live_row_remains'::text, null::text
    from dump d
   where not exists (select 1 from ({' union all '.join(f'select dump_id from {h}' for h in hits)}) x where x.dump_id = d.dump_id)
)""")
    return "recursive " + ",\n".join(parts), prev


def replace_block(path, name, new_text):
    p = HERE / path
    s = p.read_text()
    pat = re.compile(rf"-- BEGIN GENERATED {name}.*?-- END GENERATED {name}\n", re.S)
    block = f"-- BEGIN GENERATED {name} (edit build_adoption_sql.py, then run it)\n{new_text}\n-- END GENERATED {name}\n"
    assert pat.search(s), f"{path}: markers for {name} not found"
    p.write_text(pat.sub(lambda m: block, s, count=1))


def main():
    cte, left_taken = build()
    fn = f"""create or replace function legacy.plan_event_adoptions()
returns table (
  dump_id text, row_no int, dump_title text, dump_date date, dump_slug text, dump_flyer text,
  live_id text, live_slug text, live_title text, live_date date, live_flyer text, plan text, reason text, detail text
) language sql stable as $$
  with {cte}
  select {COLS} from plan;
$$;"""
    replace_block("15_load_legacy_events.sql", "adoption_plan_function", fn)
    # 14 / 14b: the same CTE inline
    replace_block("14_precheck_live_events.sql", "adoption_plan_cte", "with " + cte)
    replace_block("14b_unmatched_preview.sql", "adoption_plan_cte", "with " + cte)
    print("generated; cte chars:", len(cte))


if __name__ == "__main__":
    main()
