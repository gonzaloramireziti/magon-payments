-- Revierte 023_marketing_animation.sql. El bucket marketing-engine no se borra: si tiene archivos, vacialo desde Supabase.
alter table public.marketing_ideas
  drop column if exists animation_run,
  drop column if exists animation_look,
  drop column if exists animation_started_at;
