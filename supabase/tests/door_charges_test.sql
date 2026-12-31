-- Door charges on the local live-like schema. Rolls back.
begin;
do $$
declare ev uuid := 'a1111111-1111-4111-8111-111111111111'; c jsonb; cid uuid; tok text; b jsonb; b2 jsonb; h1 text := repeat('a', 64); h2 text := repeat('b', 64);
        ids uuid[]; tot integer; n integer; st text; scanner uuid := gen_random_uuid();
begin
  update public.events set event_date = now() + interval '2 hours', end_date = null where id = ev;
  -- bounds
  begin perform public.door_charge_create(ev, 49, 1, null, 'host'); raise exception 'FAIL: 49 accepted'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;
  begin perform public.door_charge_create(ev, 100001, 1, null, 'host'); raise exception 'FAIL: 100001 accepted'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;
  begin perform public.door_charge_create(ev, 1500, 11, null, 'host'); raise exception 'FAIL: 11 people accepted'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;

  c := public.door_charge_create(ev, 4000, 3, scanner, 'staff', 'Door Sam');
  cid := (c->>'charge_id')::uuid; tok := c->>'token';
  if c->>'state' <> 'open' or (c->>'amount_cents')::int <> 4000 then raise exception 'FAIL create %', c; end if;
  if (public.door_charge_public(tok)->>'amount_cents')::int <> 4000 then raise exception 'FAIL public'; end if;
  if public.door_charge_public('nope') is not null then raise exception 'FAIL bad token'; end if;

  -- guest phone 1 starts
  b := public.door_charge_begin(tok, null, h1, 'Guest', null);
  if (b->>'total_due_cents')::int <> 4000 then raise exception 'FAIL due %', b->>'total_due_cents'; end if;
  select array_agg(id order by seat_no), sum(price_cents - discount_cents), count(*) into ids, tot, n from public.ticket_seats where order_id = (b->>'order_id')::uuid;
  if n <> 3 or tot <> 4000 then raise exception 'FAIL seats % %', n, tot; end if;
  if b->>'group_token' is null then raise exception 'FAIL no group token'; end if;
  if public.door_charge_status(cid)->>'state' <> 'paying' then raise exception 'FAIL paying'; end if;
  -- retry same phone: same order
  b2 := public.door_charge_begin(tok, null, h1, 'Guest', null);
  if b2->>'order_id' <> b->>'order_id' then raise exception 'FAIL retry made new order'; end if;
  -- other phone while paying: refused
  begin perform public.door_charge_begin(tok, null, h2, 'Guest', null); raise exception 'FAIL: other phone allowed'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;
  -- admit before paid refused
  begin perform public.door_charge_admit(cid, scanner, 1); raise exception 'FAIL: admit unpaid'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;

  -- pay (as tkt-confirm / webhook does)
  perform public.tkt_stripe_apply('pi:test_door_1', 'checkout.session.completed', null, 'pi_test_door_1', ids, true, null, null);
  st := public.door_charge_status(cid)->>'state';
  if st <> 'paid' then raise exception 'FAIL paid state %', st; end if;
  begin perform public.door_charge_begin(tok, null, h1, 'Guest', null); raise exception 'FAIL: begin after paid'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;
  begin perform public.door_charge_cancel(cid); raise exception 'FAIL: cancel paid'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;

  -- admit 2 of 3, then the last one
  c := public.door_charge_admit(cid, scanner, 2);
  if (c->>'admitted_now')::int <> 2 or (c->>'admitted')::int <> 2 then raise exception 'FAIL admit2 %', c; end if;
  c := public.door_charge_admit(cid, scanner, 3);
  if (c->>'admitted_now')::int <> 1 or (c->>'admitted')::int <> 3 then raise exception 'FAIL admit rest %', c; end if;

  -- cancel an unpaid charge expires its seats
  c := public.door_charge_create(ev, 1500, 1, scanner, 'host', null);
  cid := (c->>'charge_id')::uuid; tok := c->>'token';
  b := public.door_charge_begin(tok, null, h2, null, null);
  if (b->>'total_due_cents')::int <> 1500 then raise exception 'FAIL due 1500'; end if;
  c := public.door_charge_cancel(cid);
  if c->>'state' <> 'canceled' then raise exception 'FAIL cancel %', c; end if;
  if exists (select 1 from public.ticket_seats where order_id = (b->>'order_id')::uuid and status <> 'expired') then raise exception 'FAIL seats not expired'; end if;
  if public.door_charge_public(tok)->>'state' <> 'canceled' then raise exception 'FAIL public canceled'; end if;

  -- expiry
  c := public.door_charge_create(ev, 2000, 2, scanner, 'host', null);
  cid := (c->>'charge_id')::uuid; tok := c->>'token';
  update public.door_charges set expires_at = now() - interval '1 minute' where id = cid;
  if public.door_charge_status(cid)->>'state' <> 'expired' then raise exception 'FAIL expired'; end if;
  begin perform public.door_charge_begin(tok, null, h2, null, null); raise exception 'FAIL: begin expired'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;

  -- hold ran out, code still valid: a new phone can start
  c := public.door_charge_create(ev, 2000, 2, scanner, 'host', null);
  cid := (c->>'charge_id')::uuid; tok := c->>'token';
  b := public.door_charge_begin(tok, null, h1, null, null);
  update public.ticket_seats set hold_until = now() - interval '1 minute' where order_id = (b->>'order_id')::uuid;
  if public.door_charge_status(cid)->>'state' <> 'open' then raise exception 'FAIL reopen %', public.door_charge_status(cid); end if;
  b2 := public.door_charge_begin(tok, null, h2, null, null);
  if b2->>'order_id' = b->>'order_id' then raise exception 'FAIL should be fresh order'; end if;

  -- signed-in payer becomes holder
  c := public.door_charge_create(ev, 1500, 1, scanner, 'host', null);
  tok := c->>'token';
  insert into auth.users (id) values ('c3333333-3333-4333-8333-333333333333') on conflict do nothing;
  b := public.door_charge_begin(tok, 'c3333333-3333-4333-8333-333333333333', null, 'Ayanna', 'a@example.com');
  if not exists (select 1 from public.ticket_seats where order_id = (b->>'order_id')::uuid and holder_id = 'c3333333-3333-4333-8333-333333333333') then raise exception 'FAIL holder'; end if;

  -- grants
  if has_table_privilege('anon', 'public.door_charges', 'select') or has_function_privilege('anon', 'public.door_charge_begin(text, uuid, text, text, text)', 'execute') then raise exception 'FAIL anon access'; end if;
  raise notice 'DOOR CHARGES PASSED';
end $$;
rollback;
