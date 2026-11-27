-- Prospectos: personas interesadas en un desarrollo, antes de entrar al embudo de Ventas.
-- Idempotente: se puede ejecutar más de una vez.

create table if not exists public.prospects (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text,
  -- Otro medio de contacto (email, Instagram, etc.) para quien no deja teléfono.
  alt_contact text,
  project_title text not null,
  notes text,
  interest_level text check (interest_level in ('low', 'medium', 'high')),
  source text not null
    check (source in ('referral', 'instagram', 'web', 'facebook', 'seller')),
  -- Si vino recomendado, qué cliente nuestro lo recomendó (opcional).
  referred_by_client_id uuid references public.clients(id) on delete set null,
  -- Cuando se pasa a Ventas, el prospecto (lead) que se creó.
  lead_id uuid references public.leads(id) on delete set null,
  created_by uuid references public.admin_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint prospects_contact_required check (
    nullif(btrim(coalesce(phone, '')), '') is not null
    or nullif(btrim(coalesce(alt_contact, '')), '') is not null
  )
);
create index if not exists idx_prospects_created on public.prospects (created_at desc);
drop trigger if exists trg_prospects_updated_at on public.prospects;
create trigger trg_prospects_updated_at before update on public.prospects
  for each row execute function public.set_updated_at();
alter table public.prospects enable row level security;
