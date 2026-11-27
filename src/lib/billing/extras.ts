// Extras variables de la factura del mes: conceptos por cliente ("Sorteo — US$ 300 c/u") y lo
// cargado en cada período ("Sorteos × 4"). Lo que se carga se suma a la factura del período:
// si ya existe y está impaga se recalcula al momento; si todavía no existe (el mes no cerró),
// la suma el ciclo de cobro cuando la genera el día 1.
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { getUsdRate } from "@/lib/exchange/rate";
import { NoticeError } from "@/lib/billing/notices";
import { invoiceMoney } from "@/lib/billing/invoicePdf";

export const EXTRA_CURRENCIES = ["ARS", "USD"] as const;
export type ExtraCurrency = (typeof EXTRA_CURRENCIES)[number];

export function isExtraCurrency(value: unknown): value is ExtraCurrency {
  return value === "ARS" || value === "USD";
}

export type BillingConcept = {
  id: string;
  client_id: string;
  name: string;
  unit_amount: number;
  currency: ExtraCurrency;
  active: boolean;
  created_at: string;
};

export type InvoiceExtra = {
  id: string;
  client_id: string;
  period: string;
  concept_id: string | null;
  description: string;
  quantity: number;
  unit_amount: number;
  currency: ExtraCurrency;
  exchange_rate: number | null;
  amount: number;
  created_by_name: string | null;
  created_at: string;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Pasa `quantity × unitAmount` de la moneda del extra a la del cliente con la cotización del dólar
 * (la misma del resumen). Devuelve el total y la cotización usada (null si no hizo falta).
 */
export function convertExtra(
  quantity: number,
  unitAmount: number,
  from: string,
  to: string,
  usdRate: number
): { amount: number; rate: number | null } {
  const total = quantity * unitAmount;
  if (from === to) return { amount: round2(total), rate: null };
  if (!(usdRate > 0)) throw new NoticeError("NO_RATE", 503, "No hay cotización del dólar para convertir el extra");
  if (from === "USD" && to === "ARS") return { amount: round2(total * usdRate), rate: usdRate };
  if (from === "ARS" && to === "USD") return { amount: round2(total / usdRate), rate: usdRate };
  throw new NoticeError("UNSUPPORTED_CURRENCY", 400, `No se puede convertir de ${from} a ${to}`);
}

/**
 * Línea de la factura para un extra, en la moneda del cliente. Si el total no se divide exacto
 * por la cantidad (pasa al convertir), va como 1 × total con la cantidad en el detalle, para que
 * la suma de las líneas dé siempre el monto de la factura.
 */
export function extraLine(
  extra: Pick<InvoiceExtra, "description" | "quantity" | "unit_amount" | "currency" | "exchange_rate" | "amount">,
  invoiceCurrency: string,
  periodLabel: string
): { description: string; detail: string; quantity: number; unitAmount: number } {
  const quantity = Number(extra.quantity);
  const amount = Number(extra.amount);
  const unit = round2(amount / quantity);
  const exact = Math.abs(unit * quantity - amount) < 0.005;
  const parts = [`Período: ${periodLabel}`];
  if (extra.currency !== invoiceCurrency || !exact) {
    parts.push(`${quantity} × ${invoiceMoney(Number(extra.unit_amount), extra.currency)}`);
  }
  if (extra.exchange_rate) parts.push(`cotización ${invoiceMoney(Number(extra.exchange_rate), "ARS")}`);
  return {
    description: extra.description,
    detail: parts.join(" · "),
    quantity: exact ? quantity : 1,
    unitAmount: exact ? unit : amount,
  };
}

/** Suma de extras por período. */
export function sumByPeriod(rows: Array<{ period: string; amount: number | string }>): Map<string, number> {
  const sums = new Map<string, number>();
  for (const row of rows) sums.set(row.period, round2((sums.get(row.period) ?? 0) + (Number(row.amount) || 0)));
  return sums;
}

/** Nuevo monto de la factura: el abono (amount - extras previos) más los extras actuales. */
export function invoiceAmountWithExtras(amount: number, previousExtras: number, extras: number): number {
  return round2(Math.max(0, amount - previousExtras) + extras);
}

/** Extras por período de un cliente, para el ciclo de cobro. Sin la migración 020 devuelve vacío. */
export async function extrasByPeriod(clientId: string, upTo: string): Promise<Map<string, number>> {
  const { data, error } = await getSupabaseAdmin()
    .from("invoice_extras")
    .select("period,amount")
    .eq("client_id", clientId)
    .lte("period", upTo);
  if (error) return new Map();
  return sumByPeriod((data ?? []) as Array<{ period: string; amount: number }>);
}

type InvoiceState = { id: string; amount: number; extras_amount: number; status: string } | null;

async function invoiceState(clientId: string, period: string): Promise<InvoiceState> {
  const { data, error } = await getSupabaseAdmin()
    .from("invoices")
    .select("id,amount,extras_amount,status")
    .eq("client_id", clientId)
    .eq("period", period)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return {
    id: data.id as string,
    amount: Number(data.amount) || 0,
    extras_amount: Number(data.extras_amount) || 0,
    status: data.status as string,
  };
}

function assertEditable(invoice: InvoiceState) {
  if (invoice?.status === "paid") {
    throw new NoticeError("INVOICE_PAID", 409, "La factura de ese mes ya está paga: cargá el extra en el mes siguiente");
  }
  if (invoice?.status === "canceled") throw new NoticeError("INVOICE_CANCELED", 409, "La factura de ese mes está anulada");
}

/** Recalcula la factura impaga del período con los extras cargados. */
async function syncInvoice(clientId: string, period: string): Promise<void> {
  const supabase = getSupabaseAdmin();
  const invoice = await invoiceState(clientId, period);
  if (!invoice || (invoice.status !== "pending" && invoice.status !== "overdue")) return;
  const { data, error } = await supabase
    .from("invoice_extras")
    .select("period,amount")
    .eq("client_id", clientId)
    .eq("period", period);
  if (error) throw error;
  const extras = sumByPeriod((data ?? []) as Array<{ period: string; amount: number }>).get(period) ?? 0;
  const { error: updateError } = await supabase
    .from("invoices")
    .update({ amount: invoiceAmountWithExtras(invoice.amount, invoice.extras_amount, extras), extras_amount: extras })
    .eq("id", invoice.id)
    .in("status", ["pending", "overdue"]);
  if (updateError) throw updateError;
}

async function clientCurrency(clientId: string): Promise<string> {
  const { data, error } = await getSupabaseAdmin().from("clients").select("currency").eq("id", clientId).maybeSingle();
  if (error) throw error;
  if (!data) throw new NoticeError("CLIENT_NOT_FOUND", 404, "Cliente no encontrado");
  return (data.currency as string) || "ARS";
}

// --- Conceptos ---

export async function listConcepts(clientId: string): Promise<BillingConcept[]> {
  const { data, error } = await getSupabaseAdmin()
    .from("billing_concepts")
    .select("*")
    .eq("client_id", clientId)
    .order("created_at");
  if (error) throw error;
  return ((data ?? []) as BillingConcept[]).map((c) => ({ ...c, unit_amount: Number(c.unit_amount) }));
}

export async function createConcept(input: {
  clientId: string;
  name: string;
  unitAmount: number;
  currency: ExtraCurrency;
}): Promise<BillingConcept> {
  const { data, error } = await getSupabaseAdmin()
    .from("billing_concepts")
    .insert({ client_id: input.clientId, name: input.name, unit_amount: input.unitAmount, currency: input.currency })
    .select("*")
    .single();
  if (error) throw error;
  return data as BillingConcept;
}

export async function updateConcept(
  id: string,
  update: Partial<{ name: string; unitAmount: number; currency: ExtraCurrency; active: boolean }>
): Promise<BillingConcept> {
  const row: Record<string, unknown> = {};
  if (update.name !== undefined) row.name = update.name;
  if (update.unitAmount !== undefined) row.unit_amount = update.unitAmount;
  if (update.currency !== undefined) row.currency = update.currency;
  if (update.active !== undefined) row.active = update.active;
  const { data, error } = await getSupabaseAdmin().from("billing_concepts").update(row).eq("id", id).select("*").single();
  if (error) throw error;
  return data as BillingConcept;
}

/** Borra el concepto. Los extras ya cargados con él se conservan (quedan sin concepto). */
export async function deleteConcept(id: string): Promise<void> {
  const { error } = await getSupabaseAdmin().from("billing_concepts").delete().eq("id", id);
  if (error) throw error;
}

// --- Extras del período ---

export async function listExtras(
  clientId: string,
  period: string
): Promise<{ extras: InvoiceExtra[]; invoiceStatus: string | null; currency: string }> {
  const { data, error } = await getSupabaseAdmin()
    .from("invoice_extras")
    .select("*")
    .eq("client_id", clientId)
    .eq("period", period)
    .order("created_at");
  if (error) throw error;
  const extras = ((data ?? []) as InvoiceExtra[]).map((e) => ({
    ...e,
    quantity: Number(e.quantity),
    unit_amount: Number(e.unit_amount),
    amount: Number(e.amount),
    exchange_rate: e.exchange_rate === null ? null : Number(e.exchange_rate),
  }));
  const [invoice, currency] = await Promise.all([invoiceState(clientId, period), clientCurrency(clientId)]);
  return { extras, invoiceStatus: invoice?.status ?? null, currency };
}

export type ExtraInput = {
  clientId: string;
  period: string;
  quantity: number;
  conceptId?: string | null;
  description?: string;
  unitAmount?: number;
  currency?: ExtraCurrency;
  createdByName?: string | null;
};

export async function addExtra(input: ExtraInput): Promise<InvoiceExtra> {
  const supabase = getSupabaseAdmin();
  assertEditable(await invoiceState(input.clientId, input.period));

  let description = input.description?.trim() ?? "";
  let unitAmount = input.unitAmount;
  let currency = input.currency;
  if (input.conceptId) {
    const { data, error } = await supabase
      .from("billing_concepts")
      .select("*")
      .eq("id", input.conceptId)
      .eq("client_id", input.clientId)
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new NoticeError("CONCEPT_NOT_FOUND", 404, "Concepto no encontrado");
    description = description || (data.name as string);
    unitAmount = unitAmount ?? Number(data.unit_amount);
    currency = currency ?? (data.currency as ExtraCurrency);
  }
  if (!description) throw new NoticeError("MISSING_DESCRIPTION", 400, "Falta la descripción del extra");
  if (unitAmount === undefined || !Number.isFinite(unitAmount) || unitAmount < 0) {
    throw new NoticeError("INVALID_AMOUNT", 400, "El monto del extra es inválido");
  }
  if (!currency) throw new NoticeError("MISSING_CURRENCY", 400, "Falta la moneda del extra");

  const target = await clientCurrency(input.clientId);
  const rate = currency === target ? 0 : (await getUsdRate()).rate;
  const converted = convertExtra(input.quantity, unitAmount, currency, target, rate);

  const { data, error } = await supabase
    .from("invoice_extras")
    .insert({
      client_id: input.clientId,
      period: input.period,
      concept_id: input.conceptId ?? null,
      description,
      quantity: input.quantity,
      unit_amount: unitAmount,
      currency,
      exchange_rate: converted.rate,
      amount: converted.amount,
      created_by_name: input.createdByName ?? null,
    })
    .select("*")
    .single();
  if (error) throw error;
  await syncInvoice(input.clientId, input.period);
  return data as InvoiceExtra;
}

export async function removeExtra(id: string): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.from("invoice_extras").select("client_id,period").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) throw new NoticeError("EXTRA_NOT_FOUND", 404, "Extra no encontrado");
  const clientId = data.client_id as string;
  const period = data.period as string;
  assertEditable(await invoiceState(clientId, period));
  const { error: deleteError } = await supabase.from("invoice_extras").delete().eq("id", id);
  if (deleteError) throw deleteError;
  await syncInvoice(clientId, period);
}

/** Extras del período listos para la factura (en la moneda del cliente). */
export async function extrasForInvoice(clientId: string, period: string): Promise<InvoiceExtra[]> {
  const { data, error } = await getSupabaseAdmin()
    .from("invoice_extras")
    .select("*")
    .eq("client_id", clientId)
    .eq("period", period)
    .order("created_at");
  if (error) return [];
  return (data ?? []) as InvoiceExtra[];
}
