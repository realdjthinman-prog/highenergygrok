-- Set NYE Ball (552742ab-024b-4184-9423-0a79ceb35ddf) VIP tier (ts4wf2k) to admits: 4.
-- Preserves all other fields on all tiers; does NOT alter rsvp_capacity (30) or ticket_tier_quantities (10).
-- Idempotent: safe to re-run.

update public.events
   set ticket_pricing_tiers = (
         select jsonb_agg(
           case
             when jsonb_typeof(elem) = 'object' and elem->>'id' = 'ts4wf2k'
               then elem || jsonb_build_object('admits', 4)
             else elem
           end
           order by ord
         )
         from jsonb_array_elements(ticket_pricing_tiers) with ordinality as t(elem, ord)
       )
 where id = '552742ab-024b-4184-9423-0a79ceb35ddf'
   and jsonb_typeof(ticket_pricing_tiers) = 'array';
