-- Pairwise precision / recall of the matcher's series (public.events.recurring_group_id) against the old site's
-- recurringGroupId (legacy.events). A pair = two events in the same series.
\pset pager off
create temp view lab as
select e.id, e.title, public.he_series_day(e.event_date) d, e.venue, e.recurring_group_id pred, nullif(l.recurring_group_id, '') truth,
       e.series_match_details->>'band' band
  from public.events e join legacy.events l on l.id = e.id::text;
create temp view pairs as
select a.id a, b.id b, a.title ta, b.title tb, a.d da, b.d db, a.venue,
       coalesce(a.pred = b.pred, false) p, coalesce(a.truth = b.truth, false) t, a.truth ga, b.truth gb
  from lab a join lab b on a.id < b.id;
select count(*) filter (where p and t) tp, count(*) filter (where p and not t) fp, count(*) filter (where t and not p) fn,
       round(count(*) filter (where p and t)::numeric / nullif(count(*) filter (where p), 0), 4) "precision",
       round(count(*) filter (where p and t)::numeric / nullif(count(*) filter (where t), 0), 4) "recall"
  from pairs;
\echo 'false-merge pairs grouped by the two true series (NULL = standalone in the old site):'
select left(min(ta), 34) title_a, left(min(tb), 34) title_b, left(ga, 8) true_a, left(gb, 8) true_b, count(*) pairs
  from pairs where p and not t group by ga, gb, least(ta, tb) order by 5 desc;
\echo 'missed pairs grouped by true series:'
select left(min(ta), 34) title, left(ga, 8) truth, count(*) pairs from pairs where t and not p group by ga order by 3 desc;
\echo 'per true series: size, predicted clusters it spans, unlinked members'
select left(min(title), 34) title, left(truth, 8) g, count(*) n, count(distinct pred) clusters, count(*) filter (where pred is null) unlinked,
       string_agg(distinct band, ',') bands
  from lab where truth is not null group by truth order by 3 desc;

-- Brand-level truth (hand-labelled, see README): the old site only grouped script-made copies of one flyer, so the
-- same party uploaded month after month under its own flyer never got a group id. These rules put same-named events
-- at the same venue into one series; everything else keeps the old site's group (or stands alone).
create temp view brand as
select l.id, coalesce(
  case
    when coalesce(v.name, l.venue) ilike 'The Office Ultra Lounge%' and public.he_series_compact(l.title) ~ '^afro(beats?)?dancehall' then 'brand:afro-dancehall'
    when coalesce(v.name, l.venue) ilike 'Club Caribbean%' and public.he_series_compact(l.title) = 'afroislandting' then 'brand:afro-island-ting'
    when public.he_series_compact(l.title) = 'womenblack' then 'brand:women-in-black'
    when coalesce(v.name, l.venue) ilike 'Kola Lounge%' and public.he_series_compact(l.title) = 'bestbothworlds' then 'brand:best-of-both-worlds'
    when public.he_series_compact(l.title) = 'shoesgame' then 'brand:shoes-game'
    when coalesce(v.name, l.venue) ilike 'Lowkey%' and public.he_series_compact(l.title) = 'bashmentparty' then 'brand:bashment-party'
    when coalesce(v.name, l.venue) ilike 'Kola Lounge%' and public.he_series_compact(l.title) = 'afrobeatsvsdancehall' then 'brand:afrobeats-vs-dancehall'
    when coalesce(v.name, l.venue) ilike 'THE EASTERN%' and public.he_series_compact(l.title) like 'jerkxjollof%' then 'brand:jerk-x-jollof-eastern'
    when l.venue ilike 'Club Caribbean%' and l.title ~* 'valentine' and l.title ~* 'red' and l.title ~* 'black' then 'brand:red-black-valentine'
  end, nullif(l.recurring_group_id, ''), l.id) label
  from legacy.events l left join legacy.venues v on v.id = l.venue_id;
\echo 'brand-level truth:'
with lab as (select e.id, e.recurring_group_id pred, b.label from public.events e join brand b on b.id = e.id::text),
pairs as (select coalesce(a.pred = b.pred, false) p, a.label = b.label t from lab a join lab b on a.id < b.id)
select count(*) filter (where p and t) tp, count(*) filter (where p and not t) fp, count(*) filter (where t and not p) fn,
       round(count(*) filter (where p and t)::numeric / nullif(count(*) filter (where p), 0), 4) "precision",
       round(count(*) filter (where p and t)::numeric / nullif(count(*) filter (where t), 0), 4) "recall"
  from pairs;
\echo 'links between events with different brand-level labels (true false merges):'
with lab as (select e.id, e.title, e.recurring_group_id pred, b.label from public.events e join brand b on b.id = e.id::text)
select left(a.title, 36) a, left(b.title, 36) b, count(*) from lab a join lab b on a.id < b.id and a.pred = b.pred and a.label <> b.label
 group by 1, 2 order by 3 desc;
\echo 'not auto-linked: suggestions and duplicates the create form / admins would see'
select e.series_match_details->>'band' band, left(e.title, 36) title, public.he_series_day(e.event_date) d,
       left(e.series_match_details->>'series_title', 30) series, e.series_match_details->>'score' score
  from public.events e where e.series_match_details->>'band' in ('suggest', 'duplicate') order by 1, 3;
