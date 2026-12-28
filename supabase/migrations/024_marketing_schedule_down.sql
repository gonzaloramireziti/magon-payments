-- Revierte 024_marketing_schedule.sql. Lo que estaba programado deja de publicarse solo.
drop index if exists public.idx_marketing_ideas_scheduled;
alter table public.marketing_ideas drop column if exists scheduled_at;
