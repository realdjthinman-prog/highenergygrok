# Retired: the first people/venues "matching" design

Decision (user, 2026-12-03): the people/venues base is Code Guardian's **he-migration** schema
(`supabase/migrations/20261203090000_he_people_venues_schema.sql`). `match_entities()` / `publish_event()` were ported onto it in
`supabase/migrations/20261205000000_matching_on_he_schema.sql`.

The files here belonged to the earlier design, which defined its own, *incompatible* `people` / `venues` / `event_people` /
`flyer_corrections` tables (different columns). They are kept for reference only, **do not run them**:

- `20261202230000_people_venues_matching.sql.retired`: the old migration (the `.retired` suffix keeps Supabase and `db push` from picking it up).
- `legacy-import-matching-design/`: the old loaders for that design (`10_load_legacy_core.sql`, `20_load_legacy_text_people.sql`, profile report).
  In the real backup `artists` / `event_artists` are empty, so these loaded almost nothing anyway.
