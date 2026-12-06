-- Puts the funeral program event back exactly as the analyser stored it (viewing date with the service's time).
update public.events set
  event_date = '2026-12-06 00:00:00+00', end_date = null, event_dates = null,
  start_time = '11:00', end_time = null,
  starts_at = '2026-12-06T16:00:00+00:00'::timestamptz, ends_at = null
where id = 'f4e93137-b94e-4dce-9671-809d4bc0b74e';
