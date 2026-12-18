-- Recap comments on past-event recaps + "N going" count on events (hidden feature).
-- Idempotent deployment script. STAGED ONLY: apply to prod Supabase only with explicit user approval.
-- The site keeps both features behind a flag that is off by default (src/lib/recapSocial.js), and the
-- UI hides them quietly until this script exists, so applying it alone changes nothing visitors see.
--
-- Builds on the optional, unapplied proposal supabase/optional/recap_social_proposal.sql (recap_comments),
-- and reuses the recap helpers from event_recaps.sql (he_private.is_past_event) and content flags
-- (he_cf_suspended). Reviews stay separate: comments are not reviews and carry no rating.
--
-- What this adds:
--   1. public.recap_comments (any signed-in, non-suspended user may comment on a past event's recap)
--   2. SECURITY DEFINER RPCs:
--        - list_recap_comments(uuid)               comments with the writer's name + approved picture
--        - add_recap_comment(uuid, text)           signed-in users, past events only, 1..600 chars
--        - delete_recap_comment(uuid)              author, event owner, or app admin
--        - list_event_going_counts(uuid[])         batched "going" counts (reservations + ticket seats)
--
-- Requires: event_recaps.sql (he_private.is_past_event), content flags (he_cf_suspended), user profiles,
-- auth ownership (he_is_admin), rsvp (reservations). Ticket seats are optional (counted when present).

begin;

do $pre$ begin
  if to_regprocedure('he_private.is_past_event(uuid)') is null then
    raise exception 'run supabase/deploy/event-recaps/event_recaps.sql first';
  end if;
  if to_regclass('public.profiles') is null then
    raise exception 'user profiles table is missing';
  end if;
end $pre$;

-- 1. Recap comments -------------------------------------------------------------------------------
create table if not exists public.recap_comments (
  id          uuid primary key default gen_random_uuid(),
  event_id    uuid not null references public.events(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  parent_id   uuid references public.recap_comments(id) on delete cascade,
  body        text not null check (length(btrim(body)) between 1 and 600),
  created_at  timestamptz not null default now()
);

create index if not exists recap_comments_event_idx on public.recap_comments (event_id, created_at desc);
create index if not exists recap_comments_user_idx on public.recap_comments (user_id);

alter table public.recap_comments enable row level security;
-- No policies and no table grants: reads and writes go only through the RPCs below.
revoke all on public.recap_comments from public, anon, authenticated;
grant all on public.recap_comments to service_role;

create or replace function public.list_recap_comments(p_event_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = 'public', 'pg_temp'
as $fn$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', c.id,
        'event_id', c.event_id,
        'user_id', c.user_id,
        'parent_id', c.parent_id,
        'body', c.body,
        'created_at', c.created_at,
        'author_name', coalesce(nullif(btrim(pr.display_name), ''), 'Attendee'),
        'author_avatar', case when pr.avatar_status = 'ok' then pr.avatar_url else null end
      )
      order by c.created_at asc
    ),
    '[]'::jsonb
  )
  from (
    select rc.*
      from public.recap_comments rc
      join public.events e on e.id = rc.event_id and e.removed_at is null
     where rc.event_id = p_event_id
     order by rc.created_at desc
     limit 500
  ) c
  left join public.profiles pr on pr.user_id = c.user_id;
$fn$;

revoke all on function public.list_recap_comments(uuid) from public;
grant execute on function public.list_recap_comments(uuid) to anon, authenticated;

create or replace function public.add_recap_comment(p_event_id uuid, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $fn$
declare
  v_uid uuid := auth.uid();
  v_body text := nullif(btrim(coalesce(p_body, '')), '');
  v_row public.recap_comments;
  v_name text;
  v_avatar text;
  v_recent integer;
begin
  if v_uid is null then
    raise exception 'sign_in: Sign in to comment';
  end if;

  if public.he_cf_suspended(v_uid) then
    raise exception 'posting_suspended: Posting is paused on your account';
  end if;

  if p_event_id is null or not exists (select 1 from public.events e where e.id = p_event_id and e.removed_at is null) then
    raise exception 'not_found: Event not found';
  end if;

  if not he_private.is_past_event(p_event_id) then
    raise exception 'not_past: Comments open once the event has passed';
  end if;

  if v_body is null then
    raise exception 'validation: Write a comment first';
  end if;

  if length(v_body) > 600 then
    raise exception 'validation: Comment must be 600 characters or fewer';
  end if;

  select count(*) into v_recent
    from public.recap_comments
   where user_id = v_uid
     and created_at > now() - interval '1 minute';
  if v_recent >= 10 then
    raise exception 'rate_limited: Slow down a little before commenting again';
  end if;

  insert into public.recap_comments (event_id, user_id, body)
  values (p_event_id, v_uid, v_body)
  returning * into v_row;

  select coalesce(nullif(btrim(pr.display_name), ''), 'Attendee'),
         case when pr.avatar_status = 'ok' then pr.avatar_url else null end
    into v_name, v_avatar
    from public.profiles pr
   where pr.user_id = v_uid;

  return jsonb_build_object(
    'id', v_row.id,
    'event_id', v_row.event_id,
    'user_id', v_row.user_id,
    'parent_id', v_row.parent_id,
    'body', v_row.body,
    'created_at', v_row.created_at,
    'author_name', coalesce(v_name, 'Attendee'),
    'author_avatar', v_avatar
  );
end $fn$;

revoke all on function public.add_recap_comment(uuid, text) from public, anon;
grant execute on function public.add_recap_comment(uuid, text) to authenticated;

create or replace function public.delete_recap_comment(p_comment_id uuid)
returns boolean
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $fn$
declare
  v_uid uuid := auth.uid();
  v_author uuid;
  v_owner uuid;
begin
  if v_uid is null then
    raise exception 'sign_in: Sign in first';
  end if;

  select c.user_id, e.owner_id
    into v_author, v_owner
    from public.recap_comments c
    join public.events e on e.id = c.event_id
   where c.id = p_comment_id;

  if not found then
    return false;
  end if;

  if v_author is distinct from v_uid
     and v_owner is distinct from v_uid
     and not public.he_is_admin() then
    raise exception 'forbidden: You cannot delete this comment';
  end if;

  delete from public.recap_comments where id = p_comment_id;
  return true;
end $fn$;

revoke all on function public.delete_recap_comment(uuid) from public, anon;
grant execute on function public.delete_recap_comment(uuid) to authenticated;

-- 2. "N going" counts -----------------------------------------------------------------------------
-- Going = people holding a spot: ticket seats in reserved / paid / free / comp, plus reservations that
-- have no seats yet (legacy or plain RSVPs), counted by party_size. Pending checkouts, expired holds,
-- refunds and voids do not count. Only the number is returned, never who is going.
create or replace function public.list_event_going_counts(p_event_ids uuid[])
returns table (event_id uuid, going_count integer)
language plpgsql
stable
security definer
set search_path = 'public', 'pg_temp'
as $fn$
declare
  v_has_seats boolean := to_regclass('public.ticket_seats') is not null;
  v_has_res boolean := to_regclass('public.reservations') is not null;
begin
  if not v_has_res then
    return query
      select distinct x.id, 0
        from unnest(coalesce(p_event_ids, '{}'::uuid[])) as x(id)
       limit 200;
    return;
  end if;

  if v_has_seats then
    return query
      with ids as (
        select distinct x.id from unnest(coalesce(p_event_ids, '{}'::uuid[])) as x(id) limit 200
      ),
      seats as (
        select ts.event_id, count(*)::integer as n
          from public.ticket_seats ts
          join ids on ids.id = ts.event_id
         where ts.status in ('reserved', 'paid', 'free', 'comp')
         group by ts.event_id
      ),
      res as (
        select r.event_id, coalesce(sum(greatest(coalesce(r.party_size, 1), 1)), 0)::integer as n
          from public.reservations r
          join ids on ids.id = r.event_id
         where coalesce(r.pay_status, 'reserved') in ('reserved', 'paid')
           and not exists (select 1 from public.ticket_seats ts where ts.order_id = r.id)
         group by r.event_id
      )
      select ids.id, (coalesce(seats.n, 0) + coalesce(res.n, 0))::integer
        from ids
        left join seats on seats.event_id = ids.id
        left join res on res.event_id = ids.id;
  else
    return query
      with ids as (
        select distinct x.id from unnest(coalesce(p_event_ids, '{}'::uuid[])) as x(id) limit 200
      ),
      res as (
        select r.event_id, coalesce(sum(greatest(coalesce(r.party_size, 1), 1)), 0)::integer as n
          from public.reservations r
          join ids on ids.id = r.event_id
         where coalesce(r.pay_status, 'reserved') in ('reserved', 'paid')
         group by r.event_id
      )
      select ids.id, coalesce(res.n, 0)::integer
        from ids
        left join res on res.event_id = ids.id;
  end if;
end $fn$;

revoke all on function public.list_event_going_counts(uuid[]) from public;
grant execute on function public.list_event_going_counts(uuid[]) to anon, authenticated;

commit;
notify pgrst, 'reload schema';
