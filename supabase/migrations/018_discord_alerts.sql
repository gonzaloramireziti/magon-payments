-- Avisos por Discord: 1 hora antes de cada reunión y cuando un ticket lleva 2 horas sin resolverse.
-- Cada columna marca que el aviso ya salió, para mandarlo una sola vez. Requiere 015.
-- Idempotente: se puede ejecutar más de una vez.

alter table public.reminders add column if not exists pre_notified_at timestamptz;
alter table public.tickets add column if not exists stale_notified_at timestamptz;

-- Los tickets que ya estaban abiertos hace más de 2 horas no se avisan de golpe al correr esto.
update public.tickets
  set stale_notified_at = now()
  where stale_notified_at is null
    and status not in ('done', 'discarded')
    and created_at < now() - interval '2 hours';

create index if not exists idx_reminders_pre_alert on public.reminders (due_at)
  where kind = 'meeting' and done_at is null and pre_notified_at is null;
create index if not exists idx_tickets_stale_alert on public.tickets (created_at)
  where stale_notified_at is null;
