-- Buscador de prospectos: cuentas de Instagram encontradas por búsquedas web (por tipo de proyecto,
-- localidad y rubro), para contactarlas a mano y, si responden, levantarlas a Prospectos.
-- Requiere 016. Idempotente: se puede ejecutar más de una vez.

create table if not exists public.prospect_search_runs (
  id uuid primary key default gen_random_uuid(),
  project_type text not null,
  locality_id text not null,
  category_id text not null,
  query text not null,
  provider text not null,
  results_count integer not null default 0,
  new_count integer not null default 0,
  created_by uuid references public.admin_users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists idx_prospect_search_runs_combo
  on public.prospect_search_runs (project_type, locality_id, category_id);
create index if not exists idx_prospect_search_runs_created on public.prospect_search_runs (created_at desc);
alter table public.prospect_search_runs enable row level security;

create table if not exists public.prospect_finds (
  id uuid primary key default gen_random_uuid(),
  project_type text not null,
  -- Cuenta de Instagram sin @, en minúsculas. Una cuenta aparece una sola vez en todo el buscador.
  ig_handle text not null,
  profile_url text not null,
  display_name text,
  snippet text,
  locality_id text not null,
  category_id text not null,
  score integer not null default 0 check (score between 0 and 100),
  signals text[] not null default '{}',
  -- Ya tiene tienda online (Tiendanube, Shopify, sitio propio...): queda oculto por defecto.
  has_solution boolean not null default false,
  status text not null default 'new' check (status in ('new', 'contacted', 'discarded', 'promoted')),
  contacted_at timestamptz,
  prospect_id uuid references public.prospects(id) on delete set null,
  search_run_id uuid references public.prospect_search_runs(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists uq_prospect_finds_handle on public.prospect_finds (ig_handle);
create index if not exists idx_prospect_finds_status on public.prospect_finds (project_type, status, score desc);
drop trigger if exists trg_prospect_finds_updated_at on public.prospect_finds;
create trigger trg_prospect_finds_updated_at before update on public.prospect_finds
  for each row execute function public.set_updated_at();
alter table public.prospect_finds enable row level security;
