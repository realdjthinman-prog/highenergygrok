-- Ticketing engine 09 (Sell tickets opens booking) on a THROWAWAY database. Synthetic data only. Needs 01-09 applied.
\set ON_ERROR_STOP on
begin;

insert into public.events (id, title, event_date, venue, status, rsvp_enabled, sell_tickets, reserve_pay_later, ticket_url) values
  ('e1111111-1111-4111-8111-111111111111', 'Closed', (current_date + 7)::timestamptz, 'Club Test', 'active', false, false, false, null),
  ('e2222222-2222-4222-8222-222222222222', 'Selling', (current_date + 7)::timestamptz, 'Club Test', 'active', true, true, true, null),
  ('e3333333-3333-4333-8333-333333333333', 'Link', (current_date + 7)::timestamptz, 'Club Test', 'active', false, false, false, 'https://posh.example/link');

do $$
declare a uuid := 'e1111111-1111-4111-8111-111111111111'; b uuid := 'e2222222-2222-4222-8222-222222222222'; c uuid := 'e3333333-3333-4333-8333-333333333333';
        r record;
begin
  -- 1. the admin sell action on a closed event opens booking
  perform public.rsvp_set_sell(a, true);
  select * into r from public.events where id = a;
  assert r.sell_tickets and r.rsvp_enabled, '1: sell on opens booking';

  -- 2. sell off leaves booking on
  perform public.rsvp_set_sell(a, false);
  select * into r from public.events where id = a;
  assert not r.sell_tickets and r.rsvp_enabled, '2: sell off keeps booking';

  -- 3. booking switched off turns sell off
  perform public.rsvp_set_sell(b, true);
  update public.events set rsvp_enabled = false where id = b;
  select * into r from public.events where id = b;
  assert not r.sell_tickets and not r.rsvp_enabled, '3: booking off turns sell off';

  -- 4. paid-only: reserve_pay_later off with sell on is kept
  update public.events set sell_tickets = true, reserve_pay_later = false where id = b;
  select * into r from public.events where id = b;
  assert r.sell_tickets and r.rsvp_enabled and not r.reserve_pay_later, '4: paid-only kept';
  update public.events set reserve_pay_later = false where id = b;
  select * into r from public.events where id = b;
  assert r.sell_tickets and r.rsvp_enabled, '4b: reserve_pay_later alone changes nothing';

  -- 5. one statement: sell on + booking off -> sell on wins
  update public.events set rsvp_enabled = false, sell_tickets = false where id = b;
  update public.events set sell_tickets = true, rsvp_enabled = false where id = b;
  select * into r from public.events where id = b;
  assert r.sell_tickets and r.rsvp_enabled, '5: sell on wins over booking off in the same statement';

  -- 6. Link mode: a link event with booking off stays booking off; the link is kept when sell turns on
  update public.events set title = 'Link 2' where id = c;
  select * into r from public.events where id = c;
  assert not r.sell_tickets and not r.rsvp_enabled and r.ticket_url = 'https://posh.example/link', '6: link event untouched';
  perform public.rsvp_set_sell(c, true);
  select * into r from public.events where id = c;
  assert r.sell_tickets and r.rsvp_enabled and r.ticket_url = 'https://posh.example/link', '6b: sell on opens booking, link kept (editor clears it on save)';
  -- switching to Link: sell off (admin call) + booking off (editor save)
  perform public.rsvp_set_sell(c, false);
  update public.events set rsvp_enabled = false where id = c;
  select * into r from public.events where id = c;
  assert not r.sell_tickets and not r.rsvp_enabled, '6c: link mode keeps booking off';

  -- 7. insert with sell on opens booking
  insert into public.events (id, title, event_date, venue, status, rsvp_enabled, sell_tickets)
  values ('e4444444-4444-4444-8444-444444444444', 'New selling', (current_date + 7)::timestamptz, 'Club Test', 'active', false, true);
  select * into r from public.events where id = 'e4444444-4444-4444-8444-444444444444';
  assert r.sell_tickets and r.rsvp_enabled, '7: insert with sell on opens booking';
end $$;

rollback;
select 'SELL OPENS BOOKING PASSED' as result;
