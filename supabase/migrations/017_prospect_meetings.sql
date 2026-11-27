-- Reuniones con prospectos: se guardan en la agenda (reminders) atadas al prospecto, presenciales
-- (con dirección opcional) o virtuales (Google Meet, Discord, WhatsApp o Zoom, con link opcional).
-- Requiere 015 y 016. Idempotente: se puede ejecutar más de una vez.

alter table public.reminders add column if not exists prospect_id uuid references public.prospects(id) on delete cascade;
alter table public.reminders add column if not exists meeting_mode text;
alter table public.reminders add column if not exists location text;
alter table public.reminders add column if not exists platform text;
alter table public.reminders add column if not exists meeting_url text;

alter table public.reminders drop constraint if exists reminders_meeting_mode_check;
alter table public.reminders add constraint reminders_meeting_mode_check
  check (meeting_mode is null or meeting_mode in ('in_person', 'virtual'));
alter table public.reminders drop constraint if exists reminders_platform_check;
alter table public.reminders add constraint reminders_platform_check
  check (platform is null or platform in ('meet', 'discord', 'whatsapp', 'zoom'));
-- Una reunión virtual siempre dice por dónde.
alter table public.reminders drop constraint if exists reminders_virtual_platform_check;
alter table public.reminders add constraint reminders_virtual_platform_check
  check (meeting_mode is distinct from 'virtual' or platform is not null);

create index if not exists idx_reminders_prospect on public.reminders (prospect_id, due_at);
