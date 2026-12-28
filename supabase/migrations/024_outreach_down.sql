-- Revierte 024_outreach.sql. Se pierde el historial de contactos; los prospectos creados quedan.
drop table if exists public.outreach_settings;
drop table if exists public.outreach_contacts;
