-- Extras variables en la factura del mes (por ejemplo, sorteos que se cobran por unidad).
-- Idempotente: se puede ejecutar más de una vez.

-- Conceptos fijos por cliente: "Sorteo — US$ 300 c/u". Cada mes solo se carga la cantidad.
create table if not exists public.billing_concepts (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  name text not null,
  unit_amount numeric(12, 2) not null check (unit_amount >= 0),
  currency text not null default 'USD' check (currency in ('ARS', 'USD')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists idx_billing_concepts_client on public.billing_concepts (client_id);
alter table public.billing_concepts enable row level security;

-- Extras cargados en un período. `amount` queda en la moneda del cliente, convertido con la
-- cotización del día en que se cargó (`exchange_rate`, null si no hizo falta convertir).
create table if not exists public.invoice_extras (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  period text not null check (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  concept_id uuid references public.billing_concepts(id) on delete set null,
  description text not null,
  quantity numeric(10, 2) not null check (quantity > 0),
  unit_amount numeric(12, 2) not null check (unit_amount >= 0),
  currency text not null check (currency in ('ARS', 'USD')),
  exchange_rate numeric(14, 4),
  amount numeric(12, 2) not null check (amount >= 0),
  created_by_name text,
  created_at timestamptz not null default now()
);
create index if not exists idx_invoice_extras_client_period on public.invoice_extras (client_id, period);
alter table public.invoice_extras enable row level security;

-- Parte de la factura que corresponde a extras (el abono es amount - extras_amount).
alter table public.invoices add column if not exists extras_amount numeric(12, 2) not null default 0;
