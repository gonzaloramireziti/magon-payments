-- Revierte 019: borra el buscador de prospectos (los prospectos ya levantados quedan).
drop table if exists public.prospect_finds;
drop table if exists public.prospect_search_runs;
