-- Undo 1/7 (the last undo). Run AFTER 03_tier_ids_discounts_undo.sql. (02 only filled seats; dropping the table here undoes it.) Safe to re-run.
-- Refuses while pay-link orders exist (they have no event and the old schema can't hold them): refund/void them and delete those rows first.
-- Every event order stays in reservations with its payment and check-in, so the old site keeps working. Lost: per-seat state
-- (transfers, re-entry counts, door scans, per-seat refunds), pay links, receipt numbers and the reserve_pay_later switch.
do $pre$ declare n integer := 0; begin
  if to_regprocedure('public.tkt_book_answer(uuid,text)') is not null then raise exception 'run 04_engine_rpcs_undo.sql first'; end if;
  if to_regclass('public.ticket_tier_id_backfill') is not null then raise exception 'run 03_tier_ids_discounts_undo.sql first'; end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'reservations' and column_name = 'kind') then
    execute 'select count(*) from public.reservations where kind <> ''event'' or event_id is null' into n;
  end if;
  if n > 0 then raise exception 'pay-link orders exist: delete them (reservations where kind = ''link'') before this undo'; end if;
end $pre$;

drop table if exists public.ticket_scans;
drop table if exists public.ticket_transfers;
drop table if exists public.ticket_seats;
drop function if exists public.tkt_mint_legacy(uuid);

update public.reservations set pay_status = null where pay_status = 'reserved';
alter table public.reservations drop constraint if exists reservations_pay_check;
alter table public.reservations add constraint reservations_pay_check check (
  (pay_status is null or pay_status in ('pending', 'paid', 'expired', 'refunded'))
  and (amount_total is null or amount_total >= 0) and (amount_refunded is null or amount_refunded >= 0)
  and (currency is null or currency ~ '^[a-z]{3}$'));
alter table public.reservations drop constraint if exists reservations_kind_check;
alter table public.reservations alter column event_id set not null;
drop index if exists public.reservations_receipt_no_uniq;
drop index if exists public.reservations_idem_uniq;
drop index if exists public.reservations_pay_link_idx;
alter table public.reservations
  drop column if exists kind, drop column if exists pay_link_id, drop column if exists receipt_no,
  drop column if exists access_key_hash, drop column if exists idem_key;
drop table if exists public.pay_links;
alter table public.events drop column if exists reserve_pay_later, drop column if exists payee_stripe_account;

drop function if exists public.tkt_receipt_no();
drop function if exists public.tkt_rand62(integer);
drop function if exists public.tkt_rand_bytes32();
drop function if exists public.tkt_short_name(text);
drop function if exists public.tkt_initials(text);
drop function if exists public.tkt_event_ended(timestamptz, date);
