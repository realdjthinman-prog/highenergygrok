# Listing kit: event_listings (optional)

The admin page `/admin/events/<id>/listings` ("Listing kit") works without this. It keeps each site's "Posted" box and listing URL in the browser (localStorage).
Apply `event_listings.sql` (same file as `supabase/migrations/20270108120000_event_listings.sql`) to also save them in the database, so they follow the admin across devices.

- Needs `he_require_admin()` (already in prod from admin_event_tools).
- Safe to re-run. Undo: `event_listings_undo.sql`.
- Check: `select to_regclass('public.event_listings'), to_regprocedure('public.admin_set_event_listing(uuid,text,boolean,text)');` -> both non-null.
- Applying SQL to prod needs the owner's OK. Nothing here has been run.
