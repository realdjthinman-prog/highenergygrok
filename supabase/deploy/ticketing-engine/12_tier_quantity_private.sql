-- Ticketing engine 12: TIER QUANTITIES PRIVATE. Paste the whole file in the Supabase SQL editor. Safe to re-run.
-- Run AFTER 11_tier_quantity.sql, and only once the Edit screen reads the quantities from the host-only places below (it would show
-- the quantity boxes empty otherwise; nothing is lost either way). Contract: docs/ticketing/API_CONTRACT.md v1.5 §8.
--
-- Why: events.ticket_pricing_tiers is readable by everyone (anon and signed-in, through the column grant of the data lockdown), so a
-- quantity kept inside it showed every visitor how many tickets each tier has. The user: guests must not see how many tickets of
-- each category there are. A JSON key can't be hidden by a column grant, so the number moves to its own private column.
--
-- The rule (one BEFORE INSERT OR UPDATE OF ticket_pricing_tiers trigger on public.events, so it holds for every writer: submit_flyer /
-- publish (Create), update_event / edit_event (Edit), the admin tools, direct SQL):
--   * a tier sent WITH "quantity": a whole number >= 0 is stored in events.ticket_tier_quantities[<tier id>]; null / "" clears it.
--     The key is then removed from the tier, so ticket_pricing_tiers never holds a quantity.
--   * a tier sent WITHOUT "quantity": the stored quantity of that tier id is kept (an Edit save that only renamed a tier, or a
--     screen that does not know about quantities, never wipes a limit).
--   * a tier no longer in the list: its quantity is dropped. ticket_pricing_tiers set to null: all are dropped.
--   * a tier that carries a quantity but has no id gets one (t + 6 hex of md5(event id, position), as 03 made them), so the
--     quantity has a stable key. Tiers without a quantity are left exactly as sent.
-- Hosts read the numbers from: my_events() (the owner's own rows include ticket_tier_quantities), update_event's answer (the
-- saved row), and the API's tier-stock action (quantity + taken + left per tier, manager / admin). Nobody else can read the column.
-- Backfill: events whose tiers still carry a quantity are moved now (live had 0 such events when this was written). Their tiers
-- change only by losing the quantity key. No other column, no seat, no order changes. The follow alerts ignore a tiers-only update.
-- Undo: undo/12_tier_quantity_private_undo.sql (drops the trigger and puts every quantity back into ticket_pricing_tiers).

do $pre$ begin
  if to_regprocedure('public.tkt_tier_limit(jsonb,jsonb,text)') is null then raise exception 'run 11_tier_quantity.sql first'; end if;
end $pre$;

create or replace function public.he_events_tier_quantity_private() returns trigger
language plpgsql set search_path = public, pg_temp as $$
declare raw jsonb := new.ticket_pricing_tiers; was jsonb := '{}'::jsonb; q jsonb := '{}'::jsonb; out jsonb := '[]'::jsonb;
        t jsonb; ord bigint; k text; v integer; changed boolean := false; used text[];
begin
  if tg_op = 'UPDATE' and jsonb_typeof(old.ticket_tier_quantities) = 'object' then was := old.ticket_tier_quantities; end if;
  if raw is null then new.ticket_tier_quantities := null; return new; end if;
  if jsonb_typeof(raw) = 'string' then begin raw := (raw #>> '{}')::jsonb; exception when others then return new; end; end if;
  if jsonb_typeof(raw) is distinct from 'array' then return new; end if;
  used := array(select x->>'id' from jsonb_array_elements(raw) x where jsonb_typeof(x) = 'object' and coalesce(btrim(x->>'id'), '') <> '');
  for t, ord in select x.v, x.o from jsonb_array_elements(raw) with ordinality as x(v, o) loop
    if jsonb_typeof(t) = 'object' then
      if t ? 'quantity' and coalesce(btrim(t->>'id'), '') = '' then
        t := jsonb_build_object('id', 't' || left(md5(new.id::text || ':' || ord), 6)) || (t - 'id');
        if t->>'id' = any(used) then t := jsonb_set(t, '{id}', to_jsonb('t' || left(md5(new.id::text || ':' || ord || ':2'), 6))); end if;
        used := used || (t->>'id');
      end if;
      k := coalesce(nullif(btrim(t->>'id'), ''), 'i' || ord);
      if t ? 'quantity' then
        v := public.tkt_qty_value(t->'quantity');
        if v is not null then q := q || jsonb_build_object(k, v); end if;
        t := t - 'quantity'; changed := true;
      elsif was ? k then
        q := q || jsonb_build_object(k, was->k);
      end if;
    end if;
    out := out || jsonb_build_array(t);
  end loop;
  if changed then new.ticket_pricing_tiers := out; end if;
  new.ticket_tier_quantities := case when q = '{}'::jsonb then null else q end;
  return new;
end $$;

revoke all on function public.he_events_tier_quantity_private() from public, anon, authenticated;

-- Sorts after he_events_a_abuse_update and he_events_sell_opens_booking: the abuse checks see the row as the caller sent it.
drop trigger if exists he_events_tier_quantity_private on public.events;
create trigger he_events_tier_quantity_private before insert or update of ticket_pricing_tiers on public.events
  for each row execute function public.he_events_tier_quantity_private();

-- the backfill (the trigger does the work)
update public.events set ticket_pricing_tiers = ticket_pricing_tiers
 where jsonb_typeof(ticket_pricing_tiers) = 'array'
   and exists (select 1 from jsonb_array_elements(ticket_pricing_tiers) x where jsonb_typeof(x) = 'object' and x ? 'quantity');
