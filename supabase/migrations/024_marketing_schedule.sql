-- Marketing: programar la publicación de un video ya aprobado. La publica el cron frecuente.
-- Idempotente: se puede ejecutar más de una vez.
alter table public.marketing_ideas add column if not exists scheduled_at timestamptz;
create index if not exists idx_marketing_ideas_scheduled on public.marketing_ideas (scheduled_at) where scheduled_at is not null;
