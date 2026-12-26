-- Revierte 022_marketing.sql. El bucket marketing-videos no se borra: si tiene archivos, vacialo desde Supabase.
drop table if exists public.marketing_ideas;
