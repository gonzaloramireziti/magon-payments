// Reglas de la bandeja de primer contacto. Sin dependencias: las usan el servidor, el panel y los tests.

export const CHANNELS = ["whatsapp", "instagram", "call"] as const;
export type Channel = (typeof CHANNELS)[number];
export const CHANNEL_LABEL: Record<Channel, string> = { whatsapp: "WhatsApp", instagram: "Instagram", call: "Llamada" };

export type OutreachStatus = "pending" | "contacted" | "replied" | "not_interested" | "no_reply" | "discarded";

export const MAX_DAILY = 15;
/** Días hasta el único seguimiento, y desde ahí hasta darlo por cerrado. */
export const FOLLOWUP_DAYS = 4;
export const CLOSE_DAYS = 7;

export type NewContact = {
  external_id: string;
  name: string;
  category: string;
  city: string | null;
  province: string | null;
  phone: string | null;
  phone_key: string | null;
  is_mobile: boolean;
  ig_handle: string | null;
  rating: number | null;
  reviews: number;
  source_date: string | null;
  rank: number;
};

// ── Teléfonos e Instagram ─────────────────────────────────────────────────────

/** Teléfono argentino → 10 dígitos (área + número) y si es celular (lleva 15, o 9 con código de país). */
export function parsePhone(raw: unknown): { key: string; mobile: boolean } | null {
  if (typeof raw !== "string") return null;
  const withFifteen = raw.trim().match(/^0?(\d{2,4})[\s-]+15[\s-]?([\d\s-]+)$/);
  if (withFifteen) {
    const key = withFifteen[1] + withFifteen[2].replace(/\D/g, "");
    if (key.length === 10) return { key, mobile: true };
  }
  let digits = raw.replace(/\D/g, "");
  let mobile = false;
  if (digits.startsWith("54") && digits.length >= 12) {
    digits = digits.slice(2);
    if (digits.startsWith("9") && digits.length === 11) {
      digits = digits.slice(1);
      mobile = true;
    }
  }
  digits = digits.replace(/^0/, "");
  return digits.length === 10 ? { key: digits, mobile } : null;
}

export function parseInstagram(urls: unknown): string | null {
  for (const url of Array.isArray(urls) ? urls : []) {
    const match = typeof url === "string" ? url.match(/instagram\.com\/([A-Za-z0-9._]{1,30})(?:[/?#]|$)/i) : null;
    if (match && !["p", "reel", "reels", "explore", "stories", "accounts"].includes(match[1].toLowerCase())) return match[1].toLowerCase();
  }
  return null;
}

type Reachable = { phone_key: string | null; is_mobile: boolean; ig_handle: string | null };

/** Por dónde conviene escribirle. Los fijos van por llamada. */
export function mainChannel(c: Reachable): Channel {
  if (c.phone_key && c.is_mobile) return "whatsapp";
  return c.ig_handle ? "instagram" : "call";
}

export function whatsappUrl(c: Pick<Reachable, "phone_key" | "is_mobile">, message: string): string | null {
  return c.phone_key ? `https://wa.me/54${c.is_mobile ? "9" : ""}${c.phone_key}?text=${encodeURIComponent(message)}` : null;
}

// ── Importación desde Prospector ──────────────────────────────────────────────

function text(value: unknown, max: number): string | null {
  return typeof value === "string" ? value.trim().slice(0, max) || null : null;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** Los que ya se trabajaron o rechazaron en Prospector no entran. */
const IMPORTABLE = new Set(["PENDIENTE_DE_APROBACION", "APROBADO"]);

/** Solo los campos que se usan, para no subir la ficha completa. */
export function slimProspect(raw: unknown): Record<string, unknown> {
  const p = record(raw);
  const { business_name, category, city, province, phone, socials, priority, status, external_ids, updated_at } = p;
  const { rating, user_rating_count } = record(record(p.audit).source_extra);
  return { business_name, category, city, province, phone, socials, priority, status, external_ids, updated_at, audit: { source_extra: { rating, user_rating_count } } };
}

/** Ficha de Prospector → contacto. Null si está descartada o no hay cómo contactarla. */
export function fromProspector(raw: unknown): NewContact | null {
  const p = record(raw);
  if (p.priority === "DESCARTADO" || !IMPORTABLE.has(String(p.status))) return null;
  const external = text(Object.values(record(p.external_ids))[0], 200);
  const name = text(p.business_name, 200);
  const category = text(p.category, 80);
  if (!external || !name || !category) return null;
  const phone = parsePhone(p.phone);
  const ig = parseInstagram(p.socials);
  if (!phone && !ig) return null;
  const extra = record(record(p.audit).source_extra);
  const rating = typeof extra.rating === "number" && extra.rating >= 0 && extra.rating <= 5 ? Math.round(extra.rating * 10) / 10 : null;
  const reviews = typeof extra.user_rating_count === "number" ? Math.max(0, Math.floor(extra.user_rating_count)) : 0;
  const reachable = { phone_key: phone?.key ?? null, is_mobile: phone?.mobile ?? false, ig_handle: ig };
  const date = text(p.updated_at, 10);
  return {
    external_id: external,
    name,
    category,
    city: text(p.city, 80),
    province: text(p.province, 80),
    phone: phone ? text(p.phone, 60) : null,
    ...reachable,
    rating,
    reviews,
    source_date: date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null,
    // Primero los que se contactan con un mensaje; después, los más conocidos.
    rank: (mainChannel(reachable) === "call" ? 0 : 1000) + Math.min(reviews, 500),
  };
}

// ── Mensajes ──────────────────────────────────────────────────────────────────

type Pitch = { about: string; question: string; reply: string };

const PITCHES: Record<string, Pitch> = {
  concesionarias: {
    about: "Trabajamos con concesionarias",
    question: "¿Hoy el stock y las ventas los llevan en Excel o ya usan algún sistema?",
    reply: "Te preguntaba porque hicimos un sistema para concesionarias: stock, ventas, caja y recibos en un solo lugar.",
  },
  inmobiliarias: {
    about: "Trabajamos con inmobiliarias",
    question: "¿Hoy los contratos y los cobros de alquileres los llevan en Excel o ya usan algún sistema?",
    reply: "Te preguntaba porque hicimos un sistema para inmobiliarias: contratos, cobros, recibos y avisos a los inquilinos en un solo lugar.",
  },
};
const GENERIC: Pitch = {
  about: "Hacemos páginas web y sistemas para negocios",
  question: "¿Ya tienen página web o por ahora se manejan con las redes?",
  reply: "Te preguntaba porque hacemos páginas simples para negocios como el tuyo, para que los encuentren en Google y les escriban directo.",
};

type ForMessage = { category: string; city: string | null; rating: number | null; reviews: number };

/** Los textos que se proponen. Quien escribe los puede retocar antes de enviar. */
export function messagesFor(c: ForMessage, sender: string): { first: string; call: string; followup: string; reply: string } {
  const pitch = PITCHES[c.category] ?? GENERIC;
  const name = sender.trim().split(/\s+/)[0];
  const intro = name ? `Soy ${name}, de Magon Software, de 9 de Julio.` : "Te escribo de Magon Software, de 9 de Julio.";
  // Solo se elogia lo que los datos respaldan.
  const goodReviews = c.rating !== null && c.rating >= 4.3 && c.reviews >= 20;
  const seen = goodReviews ? "vi que tienen muy buenas reseñas en Google" : c.city ? `los encontré buscando negocios de ${c.city}` : "los encontré en Google";
  return {
    first: `Hola, ¿cómo va? ${intro} ${pitch.about} y ${seen}. ${pitch.question}`,
    call: `Hola, ¿cómo va? ${intro.replace("Te escribo", "Te llamo")} ${pitch.about} y ${seen}. ${pitch.question} ¿Te puedo mandar un ejemplo por WhatsApp?`,
    followup: `Hola, ¿cómo va? ${intro} Te había contactado hace unos días. ${pitch.question} Si no es algo que les interese, no hay problema y no te molesto más.`,
    reply: `${pitch.reply} ¿Te mando un ejemplo para que veas cómo es? Si no te interesa, no pasa nada.`,
  };
}

// ── Días y bandeja ────────────────────────────────────────────────────────────

const TIME_ZONE = "America/Argentina/Buenos_Aires";

export function todayAr(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function hourAr(now: Date): number {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, hour: "2-digit", hourCycle: "h23" }).format(now));
}

export function isWeekend(date: string): boolean {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** El seguimiento nunca cae en fin de semana. */
export function followupDate(contactedOn: string): string {
  let date = addDays(contactedOn, FOLLOWUP_DAYS);
  while (isWeekend(date)) date = addDays(date, 1);
  return date;
}

export type QueueRow = { id: string; status: OutreachStatus; assigned_on: string | null; category: string };

/**
 * Qué contactos sumar a la bandeja de hoy. `rows` viene ordenado por prioridad. Primero vuelven los
 * que quedaron sin contactar de otros días; un descartado libera su lugar. Sábados y domingos no suma.
 */
export function planToday(rows: QueueRow[], today: string, limit: number, categories: string[]): string[] {
  if (isWeekend(today)) return [];
  const used = rows.filter((r) => r.assigned_on === today && r.status !== "discarded").length;
  const waiting = rows.filter(
    (r) => r.status === "pending" && r.assigned_on !== today && (!categories.length || categories.includes(r.category))
  );
  return [...waiting.filter((r) => r.assigned_on), ...waiting.filter((r) => !r.assigned_on)].slice(0, Math.max(0, limit - used)).map((r) => r.id);
}

/** Cambios de estado permitidos. Quien dijo que no queda cerrado para siempre. */
export function canMove(from: OutreachStatus, to: OutreachStatus): boolean {
  const moves: Record<OutreachStatus, OutreachStatus[]> = {
    pending: ["contacted", "discarded", "not_interested"],
    contacted: ["pending", "replied", "not_interested", "no_reply"],
    no_reply: ["replied", "not_interested"],
    discarded: ["pending"],
    replied: [],
    not_interested: [],
  };
  return moves[from].includes(to);
}

export type CategoryStats = { category: string; contacted: number; replied: number; notInterested: number; noReply: number };

export function statsByCategory(rows: Array<{ category: string; status: OutreachStatus; contacted_at: string | null }>): CategoryStats[] {
  const map = new Map<string, CategoryStats>();
  for (const row of rows) {
    if (!row.contacted_at) continue;
    const s = map.get(row.category) ?? { category: row.category, contacted: 0, replied: 0, notInterested: 0, noReply: 0 };
    s.contacted += 1;
    if (row.status === "replied") s.replied += 1;
    if (row.status === "not_interested") s.notInterested += 1;
    if (row.status === "no_reply") s.noReply += 1;
    map.set(row.category, s);
  }
  return [...map.values()].sort((a, b) => b.contacted - a.contacted);
}
