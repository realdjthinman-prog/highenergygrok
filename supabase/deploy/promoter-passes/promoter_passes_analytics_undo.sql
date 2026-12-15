-- Promoter passes analytics: UNDO. Safe to re-run. Drops admin_pass_summary; nothing else was touched.
drop function if exists public.admin_pass_summary(int);
