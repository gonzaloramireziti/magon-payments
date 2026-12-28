-- Primer contacto: bandeja diaria de negocios para contactar a mano (WhatsApp, Instagram o llamada),
-- con un solo seguimiento. El panel nunca envía nada. Los datos se importan desde Prospector.
-- Requiere 016. Idempotente: se puede ejecutar más de una vez.

create table if not exists public.outreach_contacts (
  id uuid primary key default gen_random_uuid(),
  -- Id del negocio en el origen (Google Places). Evita cargarlo dos veces.
  external_id text not null unique,
  name text not null,
  category text not null,
  city text,
  province text,
  phone text,
  -- Número argentino de 10 dígitos (área + número), para comparar sin importar cómo se escribió.
  phone_key text,
  is_mobile boolean not null default false,
  ig_handle text,
  rating numeric(2, 1),
  reviews integer not null default 0,
  -- Cuándo se relevaron los datos: pueden haber quedado viejos.
  source_date date,
  rank integer not null default 0,
  status text not null default 'pending'
    check (status in ('pending', 'contacted', 'replied', 'not_interested', 'no_reply', 'discarded')),
  -- Día en que apareció en la bandeja.
  assigned_on date,
  channel text check (channel in ('whatsapp', 'instagram', 'call')),
  contacted_at timestamptz,
  contacted_by uuid references public.admin_users(id) on delete set null,
  followup_on date,
  followup_at timestamptz,
  prospect_id uuid references public.prospects(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint outreach_contacts_reachable check (phone_key is not null or ig_handle is not null)
);
create index if not exists idx_outreach_queue on public.outreach_contacts (status, rank desc, id);
create index if not exists idx_outreach_assigned on public.outreach_contacts (assigned_on);
create index if not exists idx_outreach_phone on public.outreach_contacts (phone_key);
create index if not exists idx_outreach_ig on public.outreach_contacts (ig_handle);
drop trigger if exists trg_outreach_contacts_updated_at on public.outreach_contacts;
create trigger trg_outreach_contacts_updated_at before update on public.outreach_contacts
  for each row execute function public.set_updated_at();
alter table public.outreach_contacts enable row level security;

-- Una sola fila con la configuración de la bandeja.
create table if not exists public.outreach_settings (
  id integer primary key default 1 check (id = 1),
  daily_limit integer not null default 10 check (daily_limit between 1 and 15),
  -- Rubros que entran en la bandeja. Vacío = todos.
  categories text[] not null default '{concesionarias,inmobiliarias}',
  -- Usuarios que reciben el aviso de la mañana.
  notify_user_ids uuid[] not null default '{}',
  notified_on date
);
insert into public.outreach_settings (id) values (1) on conflict (id) do nothing;
alter table public.outreach_settings enable row level security;
