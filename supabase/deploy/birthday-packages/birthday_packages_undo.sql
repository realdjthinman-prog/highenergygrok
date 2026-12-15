-- Birthday packages: UNDO. Safe to re-run. Package bookings (party_requests rows with kind 'package') are DELETED: export them first:
--   select * from public.party_requests where kind = 'package';
-- Seats and orders made by packages stay (they are ordinary tickets). Flyers an approved package put in event_media (source 'party_flyer') are removed.
-- The private-bucket photos are NOT deleted by this file (delete the 'party/' folder of the private bucket by hand if you want them gone).
-- Custom party requests (kind 'custom') and the tkt_party_request* functions go back exactly as 10_party_requests.sql made them.

drop trigger if exists he_party_seat_guard on public.ticket_seats;
drop function if exists public.he_party_seat_guard();
drop trigger if exists he_party_seat_status on public.ticket_seats;
drop function if exists public.he_party_seat_status();
do $u$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'party_requests' and column_name = 'kind') then
    delete from public.event_media where id in (select flyer_media_id from public.party_requests where flyer_media_id is not null);
    delete from public.event_media where source = 'party_flyer';
    delete from public.party_requests where kind = 'package';
  end if;
end $u$;

drop function if exists public.tkt_party_book(uuid, uuid, text, text, text, jsonb, text, boolean);
drop function if exists public.tkt_party_json(uuid, boolean);
drop function if exists public.tkt_party_mine(uuid);
drop function if exists public.tkt_party_event_list(uuid);
drop function if exists public.tkt_party_get(uuid);
drop function if exists public.tkt_party_flyer_send(uuid, uuid, text);
drop function if exists public.tkt_party_host_decide(uuid, uuid, boolean, text);
drop function if exists public.tkt_party_cancel(uuid);
drop function if exists public.tkt_party_label(uuid, uuid, integer, text);
drop function if exists public.tkt_party_extend_offer(uuid);
drop function if exists public.tkt_party_claim_info(text);
drop function if exists public.package_invite_preview(text);
drop function if exists public.tkt_party_upload_note(uuid, text[]);
drop function if exists public.tkt_party_sweep(integer);
drop function if exists public.tkt_party_sweep_done(text[], uuid[]);
drop function if exists public.he_party_cutoff(timestamptz);
drop function if exists public.he_party_status(text);
drop function if exists public.he_jsonb_keys(jsonb);
drop function if exists public.he_business_days_before(date, integer);
drop function if exists public.he_business_days_after(date, integer);
drop table if exists public.party_uploads;

-- the admin list as 10_party_requests.sql made it
create or replace function public.tkt_party_requests(p_status text default null)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', r.id, 'status', r.status, 'guests', r.guests, 'note', r.note, 'admin_note', r.admin_note, 'name', r.name, 'email', r.email,
           'created_at', r.created_at, 'event', jsonb_build_object('id', e.id, 'title', e.title, 'event_date', e.event_date, 'start_time', e.start_time))
           order by r.created_at desc), '[]'::jsonb)
    from public.party_requests r join public.events e on e.id = r.event_id
   where p_status is null or r.status = p_status
$$;

revoke all on function public.tkt_party_requests(text) from public, anon, authenticated;
grant execute on function public.tkt_party_requests(text) to service_role;

alter table public.party_requests drop constraint if exists party_requests_guests_check;
alter table public.party_requests add constraint party_requests_guests_check check (guests between 5 and 500);
drop index if exists public.party_requests_reservation_key;
drop index if exists public.party_requests_event_kind_idx;
drop index if exists public.party_requests_user_pkg_idx;
alter table public.party_requests
  drop constraint if exists party_requests_kind_check, drop constraint if exists party_requests_stage_check, drop constraint if exists party_requests_reservation_fkey,
  drop constraint if exists party_requests_flyer_media_fkey, drop constraint if exists party_requests_fee_check, drop constraint if exists party_requests_honoree_len;
alter table public.party_requests
  drop column if exists kind, drop column if exists tier_id, drop column if exists reservation_id, drop column if exists stage, drop column if exists paid_at,
  drop column if exists due_by, drop column if exists honoree_name, drop column if exists honoree_birthday, drop column if exists party_names,
  drop column if exists amount_cents, drop column if exists fee_cents, drop column if exists livemode, drop column if exists consent_at,
  drop column if exists photo_key, drop column if exists photo_thumb_key, drop column if exists photo_name, drop column if exists photo_mime,
  drop column if exists photo_bytes, drop column if exists photo_w, drop column if exists photo_h, drop column if exists photo_deleted_at,
  drop column if exists flyer_draft_url, drop column if exists flyer_by, drop column if exists flyer_sent_at, drop column if exists host_note,
  drop column if exists flyer_media_id, drop column if exists flyer_url;
