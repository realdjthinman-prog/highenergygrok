-- Undo for 12_tier_quantity_private.sql: drops the trigger and its function, then puts every stored quantity back into
-- ticket_pricing_tiers[i].quantity (so nothing is lost) and empties events.ticket_tier_quantities. Safe to re-run.
-- After it, the quantities are readable by everyone again (as before 12). 11 keeps enforcing them from the JSON.
drop trigger if exists he_events_tier_quantity_private on public.events;
drop function if exists public.he_events_tier_quantity_private();
do $back$
declare e record; out jsonb; t jsonb; ord bigint; k text;
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'events' and column_name = 'ticket_tier_quantities') then return; end if;
  for e in execute 'select id, ticket_pricing_tiers tp, ticket_tier_quantities tq from public.events where ticket_tier_quantities is not null' loop
    out := e.tp;
    if jsonb_typeof(e.tp) = 'array' and jsonb_typeof(e.tq) = 'object' then
      out := '[]'::jsonb;
      for t, ord in select x.v, x.o from jsonb_array_elements(e.tp) with ordinality as x(v, o) loop
        if jsonb_typeof(t) = 'object' then
          k := coalesce(nullif(btrim(t->>'id'), ''), 'i' || ord);
          if e.tq ? k then t := t || jsonb_build_object('quantity', e.tq->k); end if;
        end if;
        out := out || jsonb_build_array(t);
      end loop;
    end if;
    execute 'update public.events set ticket_pricing_tiers = $1, ticket_tier_quantities = null where id = $2' using out, e.id;
  end loop;
end $back$;
