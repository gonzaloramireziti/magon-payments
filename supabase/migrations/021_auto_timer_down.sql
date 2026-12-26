-- Revierte 021_auto_timer.sql. Las horas ya cargadas se conservan; los ratos automáticos en curso se borran.
delete from public.time_entries where auto and running_since is not null;
alter table public.time_entries drop column if exists last_seen_at;
alter table public.time_entries drop column if exists auto;
notify pgrst, 'reload schema';
