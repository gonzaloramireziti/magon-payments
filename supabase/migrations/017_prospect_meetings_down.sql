-- Revierte 017_prospect_meetings.sql.
drop index if exists public.idx_reminders_prospect;
alter table public.reminders drop constraint if exists reminders_virtual_platform_check;
alter table public.reminders drop constraint if exists reminders_platform_check;
alter table public.reminders drop constraint if exists reminders_meeting_mode_check;
alter table public.reminders drop column if exists meeting_url;
alter table public.reminders drop column if exists platform;
alter table public.reminders drop column if exists location;
alter table public.reminders drop column if exists meeting_mode;
alter table public.reminders drop column if exists prospect_id;
