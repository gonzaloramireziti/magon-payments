-- Marketing: videos animados. Se hacen en una máquina temporal y tardan hasta una hora y media: acá queda cuál está en curso.
-- Idempotente: se puede ejecutar más de una vez.

alter table public.marketing_ideas
  add column if not exists animation_run uuid,
  add column if not exists animation_look text,
  add column if not exists animation_started_at timestamptz;

-- Privado: guarda el motor que dibuja las animaciones (motor.tar.gz). Se sube a mano desde Supabase.
insert into storage.buckets (id, name, public)
values ('marketing-engine', 'marketing-engine', false)
on conflict (id) do nothing;
