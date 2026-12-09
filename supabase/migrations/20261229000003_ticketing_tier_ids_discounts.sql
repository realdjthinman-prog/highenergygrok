-- Ticketing engine 3/7: a stable id for every ticket tier that has none (the per-tier "discount" key itself is set by owners in Edit event). Safe to re-run.
-- Run AFTER 02_backfill_seats.sql. Only ADDS an "id" key to tiers without one (flyer-read tiers); names, prices, notes and order are
-- untouched, so events still mirror their flyers. Old positional ids ("i1", "i2") keep resolving (tkt_tier_pick in 04 falls back to
-- the position), and every seat keeps its own snapshot of the tier name and price.
-- The previous value of every changed event is kept in ticket_tier_id_backfill, so 03_tier_ids_discounts_undo.sql can put it back.

do $pre$ begin
  if to_regclass('public.ticket_seats') is null then raise exception 'run 01_seats_schema.sql first'; end if;
end $pre$;

create table if not exists public.ticket_tier_id_backfill (
  event_id   uuid primary key,
  before     jsonb not null,
  after      jsonb not null,
  changed_at timestamptz not null default now()
);
alter table public.ticket_tier_id_backfill enable row level security;
revoke all on public.ticket_tier_id_backfill from public, anon, authenticated;

do $ids$
declare e record; tiers jsonb; t jsonb; ord bigint; out jsonb; changed boolean; n integer := 0; used text[];
begin
  for e in select id, ticket_pricing_tiers as tp from public.events
            where ticket_pricing_tiers is not null and jsonb_typeof(ticket_pricing_tiers) = 'array' and jsonb_array_length(ticket_pricing_tiers) > 0 loop
    tiers := e.tp; out := '[]'::jsonb; changed := false;
    used := array(select x->>'id' from jsonb_array_elements(tiers) x where jsonb_typeof(x) = 'object' and coalesce(x->>'id', '') <> '');
    for t, ord in select x.v, x.o from jsonb_array_elements(tiers) with ordinality as x(v, o) loop
      if jsonb_typeof(t) = 'object' and coalesce(btrim(t->>'id'), '') = '' then
        -- deterministic, so a re-run (or a second database) gives the same id: t + 6 hex of md5(event id, position)
        t := jsonb_build_object('id', 't' || left(md5(e.id::text || ':' || ord), 6)) || (t - 'id');
        if t->>'id' = any(used) then t := jsonb_set(t, '{id}', to_jsonb('t' || left(md5(e.id::text || ':' || ord || ':2'), 6))); end if;
        used := used || (t->>'id');
        changed := true;
      end if;
      out := out || jsonb_build_array(t);
    end loop;
    if changed then
      insert into public.ticket_tier_id_backfill (event_id, before, after) values (e.id, e.tp, out) on conflict (event_id) do nothing;
      update public.events set ticket_pricing_tiers = out where id = e.id;
      n := n + 1;
    end if;
  end loop;
  raise notice 'tier ids: % events given ids', n;
end $ids$;

select count(*) as events_with_tiers,
       count(*) filter (where exists (select 1 from jsonb_array_elements(ticket_pricing_tiers) x where jsonb_typeof(x) = 'object' and coalesce(x->>'id', '') = '')) as tiers_without_id
  from public.events where ticket_pricing_tiers is not null and jsonb_typeof(ticket_pricing_tiers) = 'array';
