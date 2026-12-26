-- Marketing: ideas de videos cortos, su guion, el video terminado y su publicación en Instagram.
-- Idempotente: se puede ejecutar más de una vez.

create table if not exists public.marketing_ideas (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  -- Guion: [{ text, highlight, cardTitle, cardSubtitle, footage }]
  scenes jsonb not null default '[]'::jsonb,
  caption text not null default '',
  hashtags text[] not null default '{}',
  -- Datos que hay que comprobar antes de producir el video.
  facts text[] not null default '{}',
  -- idea → selected (para producir) → ready (video listo) → publishing → published.
  status text not null default 'idea'
    check (status in ('idea', 'selected', 'ready', 'publishing', 'published', 'discarded')),
  video_path text,
  -- Autores de las tomas; van al final del texto publicado.
  credits text,
  ig_container_id text,
  publish_claimed_at timestamptz,
  permalink text,
  published_at timestamptz,
  approved_by_name text,
  last_error text,
  created_by uuid references public.admin_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_marketing_ideas_created on public.marketing_ideas (created_at desc);
drop trigger if exists trg_marketing_ideas_updated_at on public.marketing_ideas;
create trigger trg_marketing_ideas_updated_at before update on public.marketing_ideas
  for each row execute function public.set_updated_at();
alter table public.marketing_ideas enable row level security;

-- Público porque Instagram descarga el video desde su URL. Son piezas para publicar.
insert into storage.buckets (id, name, public)
values ('marketing-videos', 'marketing-videos', true)
on conflict (id) do nothing;
