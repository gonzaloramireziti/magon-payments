-- Revierte 018_discord_alerts.sql.
drop index if exists public.idx_tickets_stale_alert;
drop index if exists public.idx_reminders_pre_alert;
alter table public.tickets drop column if exists stale_notified_at;
alter table public.reminders drop column if exists pre_notified_at;
