-- Group check-in: one scan of a ticket whose order has more unused tickets held by the same person can admit several at once.
-- Adds functions only. tkt_scan_apply, tkt_admit, tkt_undo and tkt_collect are NOT changed, so single tickets behave exactly as before.
-- Safe to re-run. Service role only.
--
--   tkt_group_open(seat)          the unused, admittable seats of that seat's order held by the same holder (scanned seat first)
--   tkt_scan_group(scan args...)  tkt_scan_apply, then: if this fresh live scan just checked in a seat whose order has other unused
--                                 tickets held by the same holder, that check-in is taken back (same transaction) and the scan is left
--                                 waiting as result 'group_ready' so door staff can count the people and admit 1..N.
--                                 Adds 'group' { left, seat_ids, total } to the facts when more than one is left.
--   tkt_group_admit(scanner, scan, count)  admits the scanned seat + count-1 other open seats of the group, all or nothing.
--   tkt_group_undo(scanner, scan)         undoes every seat that group admit checked in.

create or replace function public.tkt_group_seat_open(p_seat_id uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.ticket_seats t
     where t.id = p_seat_id
       and t.entry_state = 'never'
       and public.tkt_eff_status(t.status, t.hold_until, t.from_reserve) in ('paid', 'free', 'comp')
       and not exists (select 1 from public.ticket_transfers x where x.seat_id = t.id and x.status = 'offered' and x.expires_at > now())
       and not (t.kind = 'link' and not exists (select 1 from public.pay_links l where l.id = t.pay_link_id and l.admits_entry)))
$$;

-- Open seats of the same order, same event / link, same holder. "Same holder": same holder_id; when both are guest seats with no
-- holder account, the same holder name (both empty counts as the same). A seat forwarded to someone else has that person's holder_id.
create or replace function public.tkt_group_open(p_seat_id uuid) returns uuid[]
language sql stable security definer set search_path = public, pg_temp as $$
  select case when not public.tkt_group_seat_open(p_seat_id) then '{}'::uuid[] else
    array(select t.id from public.ticket_seats t join public.ticket_seats s on s.id = p_seat_id
           where t.order_id = s.order_id
             and t.kind = s.kind
             and t.event_id is not distinct from s.event_id
             and t.pay_link_id is not distinct from s.pay_link_id
             and (t.holder_id is not distinct from s.holder_id)
             and (t.holder_id is not null or lower(btrim(coalesce(t.holder_name, ''))) = lower(btrim(coalesce(s.holder_name, ''))))
             and public.tkt_group_seat_open(t.id)
           order by (t.id = s.id) desc, t.seat_no, t.created_at)
  end
$$;

create or replace function public.tkt_group_facts(p_facts jsonb, p_scan_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare sc public.ticket_scans; ids uuid[]; total integer;
begin
  select * into sc from public.ticket_scans where id = p_scan_id;
  if sc.id is null or sc.seat_id is null then return p_facts; end if;
  -- waiting for the door's choice, or an amber warning that offers Admit
  if not ((sc.result = 'group_ready' and sc.resolution is null)
          or (sc.result in ('code_reused', 'code_stale', 'static_link', 'legacy_code') and sc.resolution is null)) then
    return p_facts;
  end if;
  ids := public.tkt_group_open(sc.seat_id);
  if coalesce(array_length(ids, 1), 0) < 2 then return p_facts; end if;
  select count(*) into total from public.ticket_seats t where t.order_id = sc.order_id;
  return p_facts || jsonb_build_object('group', jsonb_build_object('left', array_length(ids, 1), 'seat_ids', to_jsonb(ids), 'total', total));
end $$;

create or replace function public.tkt_scan_group(p_scanner uuid, p_ctx_kind text, p_ctx_id uuid, p_seat_id uuid, p_mode text,
                                                 p_window bigint default null, p_token text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare f jsonb; sid uuid; s public.ticket_seats; ids uuid[];
begin
  f := public.tkt_scan_apply(p_scanner, p_ctx_kind, p_ctx_id, p_seat_id, p_mode, p_window, p_token);
  sid := (f->>'scan_id')::uuid;
  if f->>'result' = 'admit' and (f->'seat'->>'seat_id') is not null then
    select * into s from public.ticket_seats where id = (f->'seat'->>'seat_id')::uuid for update;
    ids := public.tkt_group_open_after(s.id);   -- the other unused seats of this holder (the scanned seat is 'in' now)
    if coalesce(array_length(ids, 1), 0) >= 1 and s.entries = 1 then
      -- take back the automatic check-in of this first entry; the door admits the group explicitly
      update public.ticket_seats set entry_state = 'never', entries = 0, first_entry_at = null, last_entry_at = null,
             last_code_window = null, updated_at = now()
       where id = s.id;
      update public.ticket_scans set result = 'group_ready', resolution = null, resolved_by = null, resolved_at = null where id = sid;
      perform public.tkt_sync_order(s.order_id);
      f := public.tkt_scan_facts(sid, null, null, null);
    end if;
  end if;
  return public.tkt_group_facts(f, sid);
end $$;

-- unused open seats still held by the scanned seat's holder, after an admit (the scanned seat itself is in, so not counted)
create or replace function public.tkt_group_open_after(p_seat_id uuid) returns uuid[]
language sql stable security definer set search_path = public, pg_temp as $$
  select array(select t.id from public.ticket_seats t join public.ticket_seats s on s.id = p_seat_id
                where t.order_id = s.order_id and t.id <> s.id and t.kind = s.kind
                  and t.event_id is not distinct from s.event_id and t.pay_link_id is not distinct from s.pay_link_id
                  and t.holder_id is not distinct from s.holder_id
                  and (t.holder_id is not null or lower(btrim(coalesce(t.holder_name, ''))) = lower(btrim(coalesce(s.holder_name, ''))))
                  and public.tkt_group_seat_open(t.id)
                order by t.seat_no)
$$;

create or replace function public.tkt_group_admit(p_scanner uuid, p_scan_id uuid, p_count integer) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare sc public.ticket_scans; s public.ticket_seats; ids uuid[]; pick uuid[]; x uuid; n integer;
begin
  select * into sc from public.ticket_scans where id = p_scan_id for update;
  if not found then raise exception 'not_found: Scan not found'; end if;
  if sc.resolution in ('admitted', 'collected') and sc.final is not null then return sc.final; end if;   -- replay
  if sc.seat_id is null or sc.resolution is not null
     or sc.result not in ('group_ready', 'code_reused', 'code_stale', 'static_link', 'legacy_code') then
    raise exception 'not_admissible: This scan can''t be admitted';
  end if;
  -- lock the order's seats in a fixed order so two doors can't admit the same seats
  perform 1 from public.ticket_seats where order_id = sc.order_id order by id for update;
  select * into s from public.ticket_seats where id = sc.seat_id;
  if public.tkt_eff_status(s.status, s.hold_until, s.from_reserve) in ('reserved', 'pending') then
    raise exception 'not_paid: Not paid yet. Use Collected in person';
  end if;
  ids := public.tkt_group_open(s.id);
  n := coalesce(array_length(ids, 1), 0);
  if n = 0 then raise exception 'not_admissible: This ticket can''t be admitted now. Scan again'; end if;
  if p_count is null or p_count < 1 then raise exception 'validation: Pick how many to admit'; end if;
  if p_count > n then raise exception 'conflict: Only % of this group % left to admit. Scan again', n, case when n = 1 then 'is' else 'are' end; end if;
  pick := ids[1:p_count];
  foreach x in array pick loop
    update public.ticket_seats set entry_state = 'in', entries = entries + 1, first_entry_at = coalesce(first_entry_at, now()), last_entry_at = now(),
           last_scan_at = now(),
           last_code_window = case when id = s.id then greatest(coalesce(last_code_window, sc.code_window), sc.code_window) else last_code_window end,
           updated_at = now()
     where id = x;
    if x <> s.id then
      -- each admitted seat gets its own admitted scan, so undo (and a door phone's undo permission) works per seat
      insert into public.ticket_scans (scanner_id, ctx_kind, ctx_id, seat_id, order_id, result, resolution, resolved_by, resolved_at)
      values (p_scanner, sc.ctx_kind, sc.ctx_id, x, sc.order_id, 'admit', 'admitted', p_scanner, now());
    end if;
  end loop;
  perform public.tkt_sync_order(s.order_id);
  update public.ticket_scans set result = 'admit', resolution = 'admitted', resolved_by = p_scanner, resolved_at = now() where id = sc.id;
  update public.ticket_scans set final = public.tkt_scan_facts(sc.id) || jsonb_build_object('group_admitted', to_jsonb(pick)) where id = sc.id;
  return (select final from public.ticket_scans where id = sc.id)
         || jsonb_build_object('group', jsonb_build_object('admitted', p_count, 'seat_ids', to_jsonb(pick),
              'left', coalesce(array_length(public.tkt_group_open_after(s.id), 1), 0)));
end $$;

create or replace function public.tkt_group_undo(p_scanner uuid, p_scan_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare sc public.ticket_scans; ids jsonb; x uuid; n integer := 0;
begin
  select * into sc from public.ticket_scans where id = p_scan_id for update;
  if not found then raise exception 'not_found: Scan not found'; end if;
  ids := sc.final->'group_admitted';
  if ids is null or jsonb_typeof(ids) <> 'array' then raise exception 'nothing_to_undo: Not a group check-in'; end if;
  for x in select (value #>> '{}')::uuid from jsonb_array_elements(ids) order by 1 loop
    perform 1 from public.ticket_seats where id = x for update;
    if exists (select 1 from public.ticket_seats where id = x and entries > 0 and entry_state = 'in') then
      perform public.tkt_undo(p_scanner, x);
      n := n + 1;
    end if;
  end loop;
  update public.ticket_scans set final = final || jsonb_build_object('group_undone', true) where id = sc.id;
  return jsonb_build_object('ok', true, 'scan_id', sc.id, 'undone', n);
end $$;

do $grants$ declare f record; begin
  for f in select p.oid::regprocedure as p from pg_proc p where p.pronamespace = 'public'::regnamespace
            and p.proname in ('tkt_group_seat_open', 'tkt_group_open', 'tkt_group_open_after', 'tkt_group_facts', 'tkt_scan_group', 'tkt_group_admit', 'tkt_group_undo') loop
    execute 'revoke all on function ' || f.p || ' from public, anon, authenticated';
    execute 'grant execute on function ' || f.p || ' to service_role';
  end loop;
end $grants$;
