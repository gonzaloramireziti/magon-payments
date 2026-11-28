import type { NextRequest } from "next/server";
import { requireActor } from "@/lib/admin/access";
import { errorJson, okJson } from "@/lib/http";
import { isPeriod, NoticeError } from "@/lib/billing/notices";
import { getUsdRate } from "@/lib/exchange/rate";
import {
  addExtra,
  createConcept,
  deleteConcept,
  isExtraCurrency,
  listConcepts,
  listExtras,
  removeExtra,
  updateConcept,
} from "@/lib/billing/extras";

export const dynamic = "force-dynamic";

// Extras variables de la factura (sorteos, etc.) y los conceptos fijos de cada cliente.
//   GET    ?clientId=…&period=YYYY-MM          → conceptos, extras del período y estado de la factura
//   POST   { type: "concept", clientId, name, unitAmount, currency }
//   POST   { clientId, period, quantity, conceptId? | description + unitAmount + currency }
//   PATCH  { conceptId, name?, unitAmount?, currency?, active? }
//   DELETE ?extraId=… | ?conceptId=…

function fail(error: unknown, where: string) {
  if (error instanceof NoticeError) return errorJson(error.message, error.statusCode, error.code);
  const code = (error as { code?: string })?.code;
  if (code === "42P01" || code === "PGRST205" || code === "42703") {
    return errorJson("Falta ejecutar la migración 020_invoice_extras.sql", 500, "MISSING_MIGRATION");
  }
  console.error(`[api/admin/billing/extras] ${where}`, error);
  return errorJson((error as Error)?.message ?? "Error", 500, "EXTRAS_ERROR");
}

async function readBody(request: NextRequest): Promise<Record<string, unknown> | null> {
  try {
    return (await request.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

export async function GET(request: NextRequest) {
  const guard = await requireActor(request, "finance");
  if (guard instanceof Response) return guard;
  const params = request.nextUrl.searchParams;
  const clientId = params.get("clientId") ?? "";
  const period = params.get("period");
  if (!clientId) return errorJson("Falta el cliente", 400, "MISSING_CLIENT");
  if (!isPeriod(period)) return errorJson("Período inválido", 400, "INVALID_PERIOD");
  try {
    const [concepts, extras, rate] = await Promise.all([listConcepts(clientId), listExtras(clientId, period), getUsdRate()]);
    return okJson({ concepts, ...extras, usdRate: rate.rate });
  } catch (error) {
    return fail(error, "GET");
  }
}

export async function POST(request: NextRequest) {
  const actor = await requireActor(request, "finance");
  if (actor instanceof Response) return actor;
  const body = await readBody(request);
  if (!body) return errorJson("JSON inválido", 400, "BAD_JSON");
  const clientId = text(body.clientId);
  if (!clientId) return errorJson("Falta el cliente", 400, "MISSING_CLIENT");

  try {
    if (body.type === "concept") {
      const name = text(body.name);
      const unitAmount = Number(body.unitAmount);
      if (!name) return errorJson("Falta el nombre del concepto", 400, "MISSING_NAME");
      if (!Number.isFinite(unitAmount) || unitAmount < 0) return errorJson("Monto inválido", 400, "INVALID_AMOUNT");
      if (!isExtraCurrency(body.currency)) return errorJson("Moneda inválida", 400, "INVALID_CURRENCY");
      return okJson({ concept: await createConcept({ clientId, name, unitAmount, currency: body.currency }) });
    }

    if (!isPeriod(body.period)) return errorJson("Período inválido", 400, "INVALID_PERIOD");
    const quantity = Number(body.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) return errorJson("La cantidad tiene que ser mayor a 0", 400, "INVALID_QUANTITY");
    const unitAmount = body.unitAmount === undefined || body.unitAmount === null || body.unitAmount === "" ? undefined : Number(body.unitAmount);
    if (body.currency !== undefined && body.currency !== null && !isExtraCurrency(body.currency)) {
      return errorJson("Moneda inválida", 400, "INVALID_CURRENCY");
    }
    const extra = await addExtra({
      clientId,
      period: body.period,
      quantity,
      conceptId: text(body.conceptId) || null,
      description: text(body.description),
      unitAmount,
      currency: isExtraCurrency(body.currency) ? body.currency : undefined,
      createdByName: actor.name,
    });
    return okJson({ extra });
  } catch (error) {
    return fail(error, "POST");
  }
}

export async function PATCH(request: NextRequest) {
  const guard = await requireActor(request, "finance");
  if (guard instanceof Response) return guard;
  const body = await readBody(request);
  if (!body) return errorJson("JSON inválido", 400, "BAD_JSON");
  const id = text(body.conceptId);
  if (!id) return errorJson("Falta el concepto", 400, "MISSING_ID");

  const update: Parameters<typeof updateConcept>[1] = {};
  if (body.name !== undefined) {
    if (!text(body.name)) return errorJson("Falta el nombre del concepto", 400, "MISSING_NAME");
    update.name = text(body.name);
  }
  if (body.unitAmount !== undefined) {
    const amount = Number(body.unitAmount);
    if (!Number.isFinite(amount) || amount < 0) return errorJson("Monto inválido", 400, "INVALID_AMOUNT");
    update.unitAmount = amount;
  }
  if (body.currency !== undefined) {
    if (!isExtraCurrency(body.currency)) return errorJson("Moneda inválida", 400, "INVALID_CURRENCY");
    update.currency = body.currency;
  }
  if (body.active !== undefined) update.active = Boolean(body.active);
  if (Object.keys(update).length === 0) return errorJson("Nada para actualizar", 400, "EMPTY_UPDATE");

  try {
    return okJson({ concept: await updateConcept(id, update) });
  } catch (error) {
    return fail(error, "PATCH");
  }
}

export async function DELETE(request: NextRequest) {
  const guard = await requireActor(request, "finance");
  if (guard instanceof Response) return guard;
  const params = request.nextUrl.searchParams;
  const extraId = params.get("extraId");
  const conceptId = params.get("conceptId");
  try {
    if (extraId) {
      await removeExtra(extraId);
      return okJson({ deleted: extraId });
    }
    if (conceptId) {
      await deleteConcept(conceptId);
      return okJson({ deleted: conceptId });
    }
    return errorJson("Falta qué borrar", 400, "MISSING_ID");
  } catch (error) {
    return fail(error, "DELETE");
  }
}
