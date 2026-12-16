import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { subscription } from "@/lib/env";
import { localDateParts } from "@/lib/subscription/period";
import { DEFAULT_SERVICE_DESCRIPTION, INVOICE_ISSUER } from "@/lib/billing/config";
import { buildQuotePdf, type QuoteData } from "@/lib/quotes/quotePdf";
import { MAX_POINT_LENGTH, MAX_POINTS, QUOTE_CURRENCIES, type QuoteCurrency } from "@/lib/quotes/rules";

/**
 * Presupuestos: se arman en el panel y se descargan en PDF con el formato de la factura.
 * El destinatario es un potencial cliente (un prospecto, opcionalmente una de sus reuniones) o un
 * cliente existente. Llevan los puntos a considerar, el precio mensual (obligatorio) y el de
 * desarrollo (opcional). No se guardan: el PDF se genera al vuelo, como la factura.
 */

export class QuoteError extends Error {
  code: string;
  statusCode: number;
  constructor(code: string, statusCode: number, message: string) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}

const MAX_PRICE = 1_000_000_000;

export type QuoteRecipientRef =
  | { type: "prospect"; prospectId: string; meetingId: string | null }
  | { type: "client"; clientId: string };

export type QuoteRequest = {
  recipient: QuoteRecipientRef;
  title: string | null;
  points: string[];
  currency: QuoteCurrency;
  developmentPrice: number | null;
  monthlyPrice: number;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Un id del panel: vacío si no vino; error si no es un uuid (evita el 500 de Postgres).
function id(value: unknown): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (trimmed && !UUID.test(trimmed)) throw new QuoteError("INVALID_ID", 400, "Identificador inválido");
  return trimmed;
}

// Un monto del formulario: número o texto ("1500", "1500.50"). Vacío = sin monto.
function amount(value: unknown, label: string): number | null {
  if (value === null || value === undefined || (typeof value === "string" && value.trim() === "")) return null;
  const n = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isFinite(n) || n <= 0 || n > MAX_PRICE) {
    throw new QuoteError("INVALID_PRICE", 400, `El ${label} tiene que ser un monto mayor a cero`);
  }
  return Math.round(n * 100) / 100;
}

/** Valida lo que llega del panel (función pura, se prueba aparte). */
export function parseQuoteRequest(raw: Record<string, unknown>): QuoteRequest {
  const r = (raw.recipient && typeof raw.recipient === "object" ? raw.recipient : {}) as Record<string, unknown>;
  let recipient: QuoteRecipientRef;
  if (r.type === "prospect") {
    const prospectId = id(r.prospectId);
    if (!prospectId) throw new QuoteError("MISSING_RECIPIENT", 400, "Elegí el prospecto");
    recipient = { type: "prospect", prospectId, meetingId: id(r.meetingId) || null };
  } else if (r.type === "client") {
    const clientId = id(r.clientId);
    if (!clientId) throw new QuoteError("MISSING_RECIPIENT", 400, "Elegí el cliente");
    recipient = { type: "client", clientId };
  } else {
    throw new QuoteError("MISSING_RECIPIENT", 400, "Elegí si el presupuesto es para un prospecto o un cliente");
  }

  const points = (Array.isArray(raw.points) ? raw.points : [])
    .filter((p): p is string => typeof p === "string")
    .map((p) => p.trim())
    .filter(Boolean);
  if (points.length === 0) throw new QuoteError("MISSING_POINTS", 400, "Cargá al menos un punto a considerar");
  if (points.length > MAX_POINTS) throw new QuoteError("TOO_MANY_POINTS", 400, `Son hasta ${MAX_POINTS} puntos a considerar`);
  if (points.some((p) => p.length > MAX_POINT_LENGTH)) {
    throw new QuoteError("POINT_TOO_LONG", 400, `Cada punto puede tener hasta ${MAX_POINT_LENGTH} caracteres`);
  }

  const currency = raw.currency ?? "ARS";
  if (!QUOTE_CURRENCIES.includes(currency as QuoteCurrency)) {
    throw new QuoteError("INVALID_CURRENCY", 400, "La moneda tiene que ser ARS o USD");
  }

  const monthlyPrice = amount(raw.monthlyPrice, "precio mensual");
  if (monthlyPrice === null) throw new QuoteError("MISSING_MONTHLY_PRICE", 400, "Falta el precio mensual");

  const title = typeof raw.title === "string" ? raw.title.trim().slice(0, 200) || null : null;

  return {
    recipient,
    title,
    points,
    currency: currency as QuoteCurrency,
    // El desarrollo es opcional: 0 equivale a no cobrarlo.
    developmentPrice:
      raw.developmentPrice === 0 || raw.developmentPrice === "0" ? null : amount(raw.developmentPrice, "precio de desarrollo"),
    monthlyPrice,
  };
}

type Recipient = Pick<QuoteData, "recipient" | "meetingDate" | "monthlyDescription"> & { defaultTitle: string | null };

// Contactos que se imprimen: nunca el correo del cliente.
export function contactLines(...values: Array<string | null | undefined>): string[] {
  return values.filter((v): v is string => !!v && !/^[^\s@]+@[^\s@]+$/.test(v.trim()));
}

function localDate(iso: string): string {
  return localDateParts(new Date(iso), subscription.timezone).today;
}

async function prospectRecipient(prospectId: string, meetingId: string | null): Promise<Recipient> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("prospects")
    .select("name,phone,alt_contact,project_title")
    .eq("id", prospectId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new QuoteError("PROSPECT_NOT_FOUND", 404, "Prospecto no encontrado");

  let meetingDate: string | null = null;
  if (meetingId) {
    const { data: meeting, error: meetingError } = await supabase
      .from("reminders")
      .select("due_at")
      .eq("id", meetingId)
      .eq("prospect_id", prospectId)
      .maybeSingle();
    if (meetingError) throw meetingError;
    if (!meeting) throw new QuoteError("MEETING_NOT_FOUND", 404, "Esa reunión no es de este prospecto");
    meetingDate = localDate(meeting.due_at as string);
  }

  return {
    recipient: { name: data.name as string, lines: contactLines(data.phone, data.alt_contact) },
    meetingDate,
    monthlyDescription: DEFAULT_SERVICE_DESCRIPTION,
    defaultTitle: (data.project_title as string | null) ?? null,
  };
}

async function clientRecipient(clientId: string): Promise<Recipient> {
  const { data, error } = await getSupabaseAdmin()
    .from("clients")
    .select("name,phone,service_description")
    .eq("id", clientId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new QuoteError("CLIENT_NOT_FOUND", 404, "Cliente no encontrado");
  return {
    recipient: { name: data.name as string, lines: contactLines(data.phone) },
    meetingDate: null,
    monthlyDescription: (data.service_description as string | null)?.trim() || DEFAULT_SERVICE_DESCRIPTION,
    defaultTitle: null,
  };
}

function slug(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/** Arma el PDF del presupuesto a partir de lo cargado en el panel. */
export async function buildQuote(raw: Record<string, unknown>, now = new Date()) {
  const request = parseQuoteRequest(raw);
  const { defaultTitle, ...recipient } =
    request.recipient.type === "prospect"
      ? await prospectRecipient(request.recipient.prospectId, request.recipient.meetingId)
      : await clientRecipient(request.recipient.clientId);

  const issueDate = localDateParts(now, subscription.timezone).today;
  const bytes = await buildQuotePdf({
    ...recipient,
    issueDate,
    currency: request.currency,
    title: request.title ?? defaultTitle,
    points: request.points,
    developmentPrice: request.developmentPrice,
    monthlyPrice: request.monthlyPrice,
    issuer: INVOICE_ISSUER,
  });
  const name = slug(recipient.recipient.name) || "presupuesto";
  return { bytes, filename: `Presupuesto-${name}-${issueDate}.pdf` };
}
