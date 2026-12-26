-- Cronómetro automático: cuenta mientras se usa el panel.
-- Idempotente: se puede ejecutar más de una vez.

-- auto: la abrió el panel solo (no la persona con un botón).
-- last_seen_at: última señal del panel en uso; si se corta, el rato se cierra a esa hora.
alter table public.time_entries add column if not exists auto boolean not null default false;
alter table public.time_entries add column if not exists last_seen_at timestamptz;
notify pgrst, 'reload schema';
