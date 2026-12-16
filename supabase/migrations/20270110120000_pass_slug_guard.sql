-- Pass link names as root short links (highenergy.app/<name>): the database's own guard, so no client or API change can skip it.
-- Safe to re-run. UNDO: supabase/deploy/promoter-passes/pass_slug_guard_undo.sql. Needs promoter_passes.sql (ticket_passes) first.
-- NOT APPLIED by the branch that adds it: run it in the SQL editor once the owner says so (or with the next migration push).
--
-- The same rules as src/lib/passSlug.js (keep the two lists in step):
--   1. never a top-level page or file of the site (create, calendar, tickets, admin, api ...): those addresses must keep working;
--   2. never a name that looks official or like account / payment pages (highenergy, official, verify, support, login, refund ...);
--   3. never a lookalike of ANOTHER open link's name (afr0-jan7 next to afro-jan7: digits swapped for letters, i for l, dashes dropped),
--      unless the same account made both;
--   4. never the name of a DIFFERENT upcoming event (a link for one party can't pose as another party's page).

create or replace function public.he_pass_slug_skeleton(p text) returns text
language sql immutable set search_path = public, pg_temp as $$
  select translate(lower(coalesce(p, '')), '01345789i-', 'oleastbgl')
$$;

create or replace function public.he_pass_slug_reserved(p text) returns boolean
language sql immutable set search_path = public, pg_temp as $$
  select lower(coalesce(p, '')) = any (array[
    'about','account','admin','api','app','apps','assets','auth','calendar','callback','checkout','claim','create','dashboard','dj','door',
    'e','email','event','events','faq','favicon','fonts','genre','genres','help','home','import','index','login','logout','me','memorial',
    'my-tickets','new','p','pass','pass-stats','passes','pay','privacy','privacy-policy','profile','promoter','rentals','reserve','reset-password',
    'robots','rsvp','search','settings','shares','signin','signout','signup','sitemap','static','support','t','terms','terms-of-service',
    'this-weekend','ticket','tickets','unsubscribe','users','venue','venues','welcome','www','_vercel','push-sw','sw','manifest','og-default'])
$$;

create or replace function public.he_pass_slug_official(p text) returns boolean
language sql immutable set search_path = public, pg_temp as $$
  select exists (select 1 from unnest(array['highenergy','official','verify','verified','support','admin','staff','security','login','signin',
    'password','refund','billing','paypal','cashapp','venmo','zelle','stripe','giveawaywinner','winner']) w
    where position(w in replace(lower(coalesce(p, '')), '-', '')) > 0)
$$;

create or replace function public.he_pass_slug_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare sk text;
begin
  if new.slug is null or (tg_op = 'UPDATE' and new.slug is not distinct from old.slug) then return new; end if;
  new.slug := lower(btrim(new.slug));
  if new.slug !~ '^[a-z0-9][a-z0-9-]{1,29}$' or new.slug like '%--%' or new.slug like '%-' then
    raise exception 'validation: A link name is 2 to 30 letters, numbers or dashes';
  end if;
  if public.he_pass_slug_reserved(new.slug) then raise exception 'validation: That name is a page of the site. Pick another'; end if;
  if public.he_pass_slug_official(new.slug) then raise exception 'validation: That name looks official. Pick another'; end if;
  sk := public.he_pass_slug_skeleton(new.slug);
  if exists (select 1 from public.ticket_passes p
              where p.id is distinct from new.id and p.slug is not null and p.slug <> new.slug and p.status <> 'closed'
                and p.created_by is distinct from new.created_by and public.he_pass_slug_skeleton(p.slug) = sk) then
    raise exception 'conflict: That name is too close to another link. Pick another';
  end if;
  if exists (select 1 from public.events e
              where e.id is distinct from new.event_id and e.removed_at is null and coalesce(e.status, 'active') = 'active'
                and e.event_date >= now() - interval '1 day'
                and public.he_pass_slug_skeleton(trim(both '-' from regexp_replace(lower(coalesce(e.title, '')), '[^a-z0-9]+', '-', 'g'))) = sk) then
    raise exception 'conflict: That name matches another event. Pick another';
  end if;
  return new;
end $$;

drop trigger if exists he_pass_slug_guard on public.ticket_passes;
create trigger he_pass_slug_guard before insert or update of slug on public.ticket_passes for each row execute function public.he_pass_slug_guard();

revoke all on function public.he_pass_slug_guard() from public, anon, authenticated;
