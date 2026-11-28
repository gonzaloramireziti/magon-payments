-- Revierte 020_invoice_extras.sql. Las facturas impagas quedan con el monto que tenían (abono + extras).
alter table public.invoices drop column if exists extras_amount;
drop table if exists public.invoice_extras;
drop table if exists public.billing_concepts;
