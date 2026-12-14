-- Undo for ticket_sales_summary.sql (20270104000000): drops the two read-only functions. No table or data is touched.
-- The Analytics page hides its paid-ticket parts when these functions are missing.
drop function if exists public.admin_ticket_sales_top_events(int, int);
drop function if exists public.admin_ticket_sales_summary(int);
