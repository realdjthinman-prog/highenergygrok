-- Undo STEP 2. Un-hides exactly the rows a cleanup run hid (matched on hidden_batch), nothing else.
-- 1) see the batches:
select hidden_batch, count(*) as rows, min(hidden_at) as hidden_at, min(hidden_reason) as example_reason
  from public.events where hidden_batch like 'copies:%' group by hidden_batch order by min(hidden_at);
-- 2) paste a batch id and run:
-- select public.unhide_series_batch('copies:20261207T000000');
