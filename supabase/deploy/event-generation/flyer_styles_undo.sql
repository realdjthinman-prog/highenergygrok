-- Undo event generation stage 1: drops only public.flyer_styles (the stored flyer descriptions; they can be re-generated).
drop table if exists public.flyer_styles;
