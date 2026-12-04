-- STEP 2 (writes): hide - never delete - the future-dated rows that look like script-generated copies.
-- Run 20261207_review_generated_copies.sql first and read list C. This script does nothing until you set CONFIRMED to true.
--
--   * touches only rows in public.series_generated_copies with confidence certain/likely that are not already hidden
--   * default scope: dated AFTER the cutoff (today). Past copies are left visible unless you enable the optional block
--   * every hidden row gets is_hidden = true, hidden_reason, hidden_at and a hidden_batch id, so it can be found and reversed
--   * reverse everything with 20261207_undo_hide_generated_copies.sql (or: select public.unhide_series_batch('<batch id>'))
do $$
declare
  CONFIRMED        constant boolean := false;                                              -- <== flip to true after reviewing
  CUTOFF           constant date    := (now() at time zone 'America/Detroit')::date;       -- hide copies dated after this day
  ALSO_PAST_COPIES constant boolean := false;                                              -- true: also hide certain/likely copies dated on or before CUTOFF
  batch   text := 'copies:' || to_char(now(), 'YYYYMMDD"T"HH24MISS');
  n_rows  int;
  r       record;
begin
  create temp table _copies_to_hide on commit drop as
    select g.event_id, g.series_id, g.event_day, g.confidence, g.signals
      from public.series_generated_copies g
     where g.confidence in ('certain', 'likely') and not g.is_hidden
       and (g.event_day > CUTOFF or ALSO_PAST_COPIES);
  select count(*) into n_rows from _copies_to_hide;
  raise notice 'cutoff %, past copies %, rows that match: %', CUTOFF, ALSO_PAST_COPIES, n_rows;
  for r in select coalesce(series_id, '(no series)') as sid, count(*) as n, min(event_day) as first, max(event_day) as last
             from _copies_to_hide group by 1 order by 2 desc loop
    raise notice '  % : % rows, % to %', r.sid, r.n, r.first, r.last;
  end loop;
  if not CONFIRMED then
    raise notice 'CONFIRMED is false: nothing was changed. Set CONFIRMED to true to hide these rows.';
    return;
  end if;
  update public.events e
     set is_hidden = true, hidden_at = now(), hidden_batch = batch,
         hidden_reason = 'generated copy (' || array_to_string(c.signals, ', ') || ')'
    from _copies_to_hide c where e.id = c.event_id;
  get diagnostics n_rows = row_count;
  raise notice 'hid % rows. Batch id: %   (undo: select public.unhide_series_batch(''%'');)', n_rows, batch, batch;
end $$;
