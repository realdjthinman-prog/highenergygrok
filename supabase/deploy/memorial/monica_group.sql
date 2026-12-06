-- Monica's memorial group. Run AFTER supabase/migrations/20261214000000_memorial_groups.sql. Paste in Supabase > SQL Editor > Run.
-- Idempotent: fixed ids + "on conflict do nothing", so running it twice changes nothing the second time.
--
-- 1) creates the group, text EXACTLY as printed on the funeral program (only the year of each part is inferred from its date)
-- 2) adds the two program parts as events: the Viewing (Sun Dec 6) and the Services (Mon Dec 7)
-- 3) links the 3 events already posted: Nine Night (Dec 5), Celebrating a Life of Legacy (Dec 6), Repass (Dec 7)
-- Linked events leave the regular feed and show under the memorial banner instead. Nothing else on them changes.
--
-- Photo: /memorial/monica-program.jpg is the funeral program image, shipped with the site (public/memorial/monica-program.jpg,
-- added to the repo by the person who has the file). Until that file is deployed, the banner and memorial view fall back to the
-- Nine Night flyer automatically, so nothing breaks. No upload and no storage credentials are needed.
--
-- Expected result (last statement): one row  monica_group | 1 | 5 | 2
--   (1 group, 5 linked events, of which 2 are the program parts added here)
-- Undo: supabase/deploy/memorial/monica_group_undo.sql

insert into public.memorial_groups (id, name, life_dates, details, photo_url, is_active)
values ('6d0f3a52-9c1e-4b7a-8f25-3e9d1c7b4a10',
        'Celebrating the life of Monica Brownin · Yvette',
        'April 9, 1969 - November 24, 2026',
        E'Attire Red, Gold & Animal Print\nFloral arrangements may be sent directly to Kemp Funeral Home',
        '/memorial/monica-program.jpg',
        true)
on conflict (id) do nothing;

-- The program parts. inserted_via 'import' keeps them out of automatic series linking.
insert into public.events (id, title, event_date, start_time, end_time, starts_at, ends_at, event_tz, venue, venue_address,
                           description, raw_date_text, flyer_url, status, is_hidden, is_discontinued, is_recurring, main_page_status, inserted_via, memorial_group_id)
values
  -- "Sunday, December 6th, 4PM-7PM, Kemp Funeral Home, 24585 Evergreen Rd | Southfield, MI"
  ('6d0f3a52-9c1e-4b7a-8f25-3e9d1c7b4a11', 'Viewing', '2026-12-06', '16:00', '19:00',
   '2026-12-06 16:00 America/Detroit'::timestamptz, '2026-12-06 19:00 America/Detroit'::timestamptz, 'America/Detroit',
   'Kemp Funeral Home', '24585 Evergreen Rd, Southfield, MI',
   null, 'Sunday, December 6th, 4PM-7PM', '/memorial/monica-program.jpg', 'active', false, false, false, 'approved', 'import', '6d0f3a52-9c1e-4b7a-8f25-3e9d1c7b4a10'),
  -- "Monday, December 7th: 10AM Family Hour | 11AM Service, El Bethel Baptist Church, 25295 Grand River Avenue | Redford, MI"
  ('6d0f3a52-9c1e-4b7a-8f25-3e9d1c7b4a12', 'Services', '2026-12-07', '10:00', null,
   '2026-12-07 10:00 America/Detroit'::timestamptz, null, 'America/Detroit',
   'El Bethel Baptist Church', '25295 Grand River Avenue, Redford, MI',
   '10AM Family Hour | 11AM Service', 'Monday, December 7th', '/memorial/monica-program.jpg', 'active', false, false, false, 'approved', 'import', '6d0f3a52-9c1e-4b7a-8f25-3e9d1c7b4a10')
on conflict (id) do nothing;

-- The 3 events already posted (ids from the live events table).
update public.events
   set memorial_group_id = '6d0f3a52-9c1e-4b7a-8f25-3e9d1c7b4a10'
 where id in ('f48cfffc-3977-4faf-a038-0c2211f357c2',   -- Celebrating the Life of Monica (Nine Night, Sat Dec 5, 7 PM, 876 Exclusive)
              '0a6a544e-1736-4cad-b1a6-d5aafd91e871',   -- CELEBRATING A LIFE OF LEGACY (Sun Dec 6, 4 PM, Club Caribbean)
              'f45e822d-8dd2-4d3b-abc6-619d0c3e394b')   -- Celebrating a Life Well Lived (Repass, Mon Dec 7, 2 PM, Club Caribbean)
   and memorial_group_id is distinct from '6d0f3a52-9c1e-4b7a-8f25-3e9d1c7b4a10';

select 'monica_group' as status,
       (select count(*) from public.memorial_groups where id = '6d0f3a52-9c1e-4b7a-8f25-3e9d1c7b4a10') as groups,
       (select count(*) from public.events where memorial_group_id = '6d0f3a52-9c1e-4b7a-8f25-3e9d1c7b4a10') as linked_events,
       (select count(*) from public.events where id in ('6d0f3a52-9c1e-4b7a-8f25-3e9d1c7b4a11', '6d0f3a52-9c1e-4b7a-8f25-3e9d1c7b4a12')) as program_parts;
