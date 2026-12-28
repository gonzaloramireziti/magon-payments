import { notify } from "@/lib/env";
import type { Actor } from "@/lib/admin/access";
import { notifyUser } from "@/lib/notify/service";
import { saveProspect } from "@/lib/prospects/service";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import {
  addDays,
  canMove,
  CHANNELS,
  CLOSE_DAYS,
  followupDate,
  fromProspector,
  hourAr,
  isWeekend,
  mainChannel,
  MAX_DAILY,
  messagesFor,
  parsePhone,
  planToday,
  statsByCategory,
  todayAr,
  CHANNEL_LABEL,
  type CategoryStats,
  type Channel,
  type NewContact,
  type OutreachStatus,
  type QueueRow,
} from "./rules";

/**
 * Primer contacto (migración 024): cada día hábil elige unos pocos negocios importados de Prospector
 * y deja el mensaje escrito. Lo envía una persona: acá no hay, ni tiene que haber, envío automático
 * a negocios. Hay un solo seguimiento y quien dice que no queda cerrado. Solo admins.
 */

export class OutreachError extends Error {
  code: string;
  statusCode: number;
  constructor(code: string, statusCode: number, message: string) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}

type Row = Omit<NewContact, "rank"> & {
  id: string;
  status: OutreachStatus;
  assigned_on: string | null;
  channel: Channel | null;
  contacted_at: string | null;
  followup_on: string | null;
  followup_at: string | null;
  prospect_id: string | null;
};

export type Contact = Omit<Row, "external_id"> & {
  maps_url: string;
  main_channel: Channel;
  messages: ReturnType<typeof messagesFor>;
};

type Settings = { daily_limit: number; categories: string[]; notify_user_ids: string[]; notified_on: string | null };

const COLUMNS =
  "id,external_id,name,category,city,province,phone,phone_key,is_mobile,ig_handle,rating,reviews,source_date,status,assigned_on,channel,contacted_at,followup_on,followup_at,prospect_id";

function toContact(row: Row, sender: string): Contact {
  const { external_id, ...rest } = row;
  // numeric llega como texto o número según el driver.
  const rating = row.rating === null ? null : Number(row.rating);
  const query = [row.name, row.city].filter(Boolean).join(" ");
  return {
    ...rest,
    rating,
    maps_url: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}&query_place_id=${encodeURIComponent(external_id)}`,
    main_channel: mainChannel(row),
    messages: messagesFor({ ...row, rating }, sender),
  };
}

/** Lee todas las filas: Supabase devuelve hasta 1000 por pedido. */
async function readAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const size = 1000;
  const rows: T[] = [];
  for (let from = 0; ; from += size) {
    const { data, error } = await page(from, from + size - 1);
    if (error) throw error;
    const chunk = (data ?? []) as T[];
    rows.push(...chunk);
    if (chunk.length < size) return rows;
  }
}

async function loadSettings(): Promise<Settings> {
  const { data, error } = await getSupabaseAdmin().from("outreach_settings").select("daily_limit,categories,notify_user_ids,notified_on").eq("id", 1).single();
  if (error) throw error;
  return data as Settings;
}

/** Cierra los que no contestaron el seguimiento y completa la bandeja del día. */
async function prepareToday(settings: Settings, today: string): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { error: closeError } = await supabase
    .from("outreach_contacts")
    .update({ status: "no_reply" })
    .eq("status", "contacted")
    .lt("followup_at", `${addDays(today, -CLOSE_DAYS)}T00:00:00-03:00`);
  if (closeError) throw closeError;

  // Todo en una consulta: dos personas que abren el panel a la vez ven lo mismo y eligen los mismos.
  const rubros = settings.categories.map((c) => `"${c.replace(/["\\]/g, "\\$&")}"`).join(",");
  const waiting = rubros ? `and(status.eq.pending,category.in.(${rubros}))` : "status.eq.pending";
  const { data, error } = await supabase
    .from("outreach_contacts")
    .select("id,status,assigned_on,category")
    .or(`assigned_on.eq.${today},${waiting}`)
    .order("assigned_on", { ascending: false, nullsFirst: false })
    .order("rank", { ascending: false })
    .order("id")
    .limit(500);
  if (error) throw error;
  const ids = planToday((data ?? []) as QueueRow[], today, settings.daily_limit, settings.categories);
  if (!ids.length) return;
  const { error: assignError } = await supabase.from("outreach_contacts").update({ assigned_on: today }).in("id", ids).eq("status", "pending");
  if (assignError) throw assignError;
}

export type Board = {
  weekend: boolean;
  settings: { dailyLimit: number; categories: string[]; notifyMe: boolean };
  categories: Array<{ name: string; pending: number }>;
  today: Contact[];
  doneToday: number;
  followups: Contact[];
  waiting: Contact[];
  stats: CategoryStats[];
};

export async function getBoard(actor: Actor, now = new Date()): Promise<Board> {
  const supabase = getSupabaseAdmin();
  const today = todayAr(now);
  const settings = await loadSettings();
  await prepareToday(settings, today);

  const [queue, contacted, pending, worked] = await Promise.all([
    supabase.from("outreach_contacts").select(COLUMNS).eq("assigned_on", today).neq("status", "discarded").order("rank", { ascending: false }).order("id"),
    supabase.from("outreach_contacts").select(COLUMNS).eq("status", "contacted").order("followup_on").order("id").limit(500),
    readAll<{ category: string }>((from, to) =>
      supabase.from("outreach_contacts").select("category").eq("status", "pending").order("id").range(from, to)
    ),
    readAll<{ category: string; status: OutreachStatus; contacted_at: string | null }>((from, to) =>
      supabase.from("outreach_contacts").select("category,status,contacted_at").not("contacted_at", "is", null).order("id").range(from, to)
    ),
  ]);
  if (queue.error) throw queue.error;
  if (contacted.error) throw contacted.error;

  const counts = new Map<string, number>(settings.categories.map((c) => [c, 0]));
  for (const { category } of pending) counts.set(category, (counts.get(category) ?? 0) + 1);
  const all = (queue.data ?? []) as unknown as Row[];
  const open = (contacted.data ?? []) as unknown as Row[];
  const due = (row: Row) => !row.followup_at && row.followup_on !== null && row.followup_on <= today;
  return {
    weekend: isWeekend(today),
    settings: {
      dailyLimit: settings.daily_limit,
      categories: settings.categories,
      notifyMe: Boolean(actor.userId && settings.notify_user_ids.includes(actor.userId)),
    },
    categories: [...counts].map(([name, n]) => ({ name, pending: n })).sort((a, b) => a.name.localeCompare(b.name)),
    today: all.filter((r) => r.status === "pending").map((r) => toContact(r, actor.name)),
    doneToday: all.filter((r) => r.status !== "pending").length,
    followups: open.filter(due).map((r) => toContact(r, actor.name)),
    waiting: open.filter((r) => !due(r)).map((r) => toContact(r, actor.name)),
    stats: statsByCategory(worked),
  };
}

export async function saveSettings(actor: Actor, raw: Record<string, unknown>): Promise<void> {
  const values: Record<string, unknown> = {};
  if (raw.dailyLimit !== undefined) {
    const limit = Number(raw.dailyLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_DAILY) throw new OutreachError("INVALID_LIMIT", 400, `Pueden ser de 1 a ${MAX_DAILY} por día`);
    values.daily_limit = limit;
  }
  if (raw.categories !== undefined) {
    if (!Array.isArray(raw.categories)) throw new OutreachError("INVALID_CATEGORIES", 400, "Rubros inválidos");
    values.categories = [...new Set(raw.categories.filter((c): c is string => typeof c === "string" && !!c.trim()).map((c) => c.trim().slice(0, 80)))].slice(0, 100);
  }
  if (typeof raw.notifyMe === "boolean") {
    if (!actor.userId) throw new OutreachError("NEEDS_USER", 403, "El acceso de emergencia no recibe avisos: entrá con tu usuario.");
    const others = (await loadSettings()).notify_user_ids.filter((id) => id !== actor.userId);
    values.notify_user_ids = raw.notifyMe ? [...others, actor.userId] : others;
  }
  if (!Object.keys(values).length) return;
  const { error } = await getSupabaseAdmin().from("outreach_settings").update(values).eq("id", 1);
  if (error) throw error;
}

// ── Importar ──────────────────────────────────────────────────────────────────

const normalizeName = (name: string) => name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Teléfonos, cuentas y nombres de quienes ya son clientes, prospectos o fueron contactados desde el buscador. */
async function knownPeople(): Promise<{ phones: Set<string>; handles: Set<string>; names: Set<string> }> {
  const supabase = getSupabaseAdmin();
  const [clients, leads, prospects, finds] = await Promise.all([
    readAll<{ name: string; phone: string | null }>((a, b) => supabase.from("clients").select("name,phone").order("id").range(a, b)),
    readAll<{ company: string; phone: string | null }>((a, b) => supabase.from("leads").select("company,phone").order("id").range(a, b)),
    readAll<{ name: string; phone: string | null; alt_contact: string | null }>((a, b) =>
      supabase.from("prospects").select("name,phone,alt_contact").order("id").range(a, b)
    ),
    readAll<{ ig_handle: string }>((a, b) => supabase.from("prospect_finds").select("ig_handle").neq("status", "new").order("id").range(a, b)),
  ]);
  const phones = [...clients, ...leads, ...prospects].map((p) => parsePhone(p.phone)?.key).filter((k): k is string => !!k);
  const handles = prospects.map((p) => p.alt_contact?.match(/@([A-Za-z0-9._]{1,30})/)?.[1].toLowerCase()).filter((h): h is string => !!h);
  return {
    phones: new Set(phones),
    handles: new Set([...handles, ...finds.map((f) => f.ig_handle)]),
    names: new Set([...clients.map((c) => c.name), ...leads.map((l) => l.company), ...prospects.map((p) => p.name)].map(normalizeName).filter(Boolean)),
  };
}

export const MAX_IMPORT = 200;

/** Carga fichas de Prospector (de a tandas). Las que siguen pendientes se actualizan; las trabajadas no se tocan. */
export async function importProspects(raw: unknown): Promise<{ added: number; updated: number; skipped: number }> {
  if (!Array.isArray(raw)) throw new OutreachError("INVALID_IMPORT", 400, "El archivo no tiene fichas de Prospector");
  if (raw.length > MAX_IMPORT) throw new OutreachError("IMPORT_TOO_BIG", 400, `Se importan de a ${MAX_IMPORT} como máximo`);
  const byId = new Map<string, NewContact>();
  for (const item of raw) {
    const contact = fromProspector(item);
    if (contact) byId.set(contact.external_id, contact);
  }
  const contacts = [...byId.values()];
  if (!contacts.length) return { added: 0, updated: 0, skipped: raw.length };

  const supabase = getSupabaseAdmin();
  const phones = contacts.map((c) => c.phone_key).filter((k): k is string => !!k);
  const handles = contacts.map((c) => c.ig_handle).filter((h): h is string => !!h);
  const find = (column: string, values: string[]) => supabase.from("outreach_contacts").select("external_id,status,phone_key,ig_handle").in(column, values);
  const [known, ...found] = await Promise.all([knownPeople(), find("external_id", [...byId.keys()]), find("phone_key", phones), find("ig_handle", handles)]);
  const status = new Map<string, OutreachStatus>();
  const phoneOwner = new Map<string, string>();
  const handleOwner = new Map<string, string>();
  for (const { data, error } of found) {
    if (error) throw error;
    for (const row of data ?? []) {
      status.set(row.external_id, row.status);
      if (row.phone_key) phoneOwner.set(row.phone_key, row.external_id);
      if (row.ig_handle) handleOwner.set(row.ig_handle, row.external_id);
    }
  }

  const accepted: NewContact[] = [];
  let updated = 0;
  for (const c of contacts) {
    const current = status.get(c.external_id);
    if (current && current !== "pending") continue;
    if ((c.phone_key && known.phones.has(c.phone_key)) || (c.ig_handle && known.handles.has(c.ig_handle)) || known.names.has(normalizeName(c.name))) continue;
    // Dos locales con el mismo teléfono o Instagram son la misma persona: se le escribe una vez.
    if ((phoneOwner.get(c.phone_key ?? "") ?? c.external_id) !== c.external_id) continue;
    if ((handleOwner.get(c.ig_handle ?? "") ?? c.external_id) !== c.external_id) continue;
    if (c.phone_key) phoneOwner.set(c.phone_key, c.external_id);
    if (c.ig_handle) handleOwner.set(c.ig_handle, c.external_id);
    accepted.push(c);
    if (current) updated += 1;
  }
  if (accepted.length) {
    const { error } = await supabase.from("outreach_contacts").upsert(accepted, { onConflict: "external_id" });
    if (error) throw error;
  }
  return { added: accepted.length - updated, updated, skipped: raw.length - accepted.length };
}

// ── Acciones ──────────────────────────────────────────────────────────────────

async function getRow(id: unknown): Promise<Row> {
  if (typeof id !== "string" || !id) throw new OutreachError("MISSING_ID", 400, "Falta el contacto");
  const { data, error } = await getSupabaseAdmin().from("outreach_contacts").select(COLUMNS).eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) throw new OutreachError("NOT_FOUND", 404, "Ese contacto no existe");
  return data as unknown as Row;
}

/** Cambia la fila solo si sigue en el estado que se leyó: otro pudo tocarla antes. */
async function change(row: Row, values: Record<string, unknown>): Promise<void> {
  const { data, error } = await getSupabaseAdmin().from("outreach_contacts").update(values).eq("id", row.id).eq("status", row.status).select("id");
  if (error) throw error;
  if (!data?.length) throw new OutreachError("CHANGED", 409, "Otra persona ya actualizó este contacto. Recargá la bandeja.");
}

function requireMove(row: Row, to: OutreachStatus) {
  if (!canMove(row.status, to)) throw new OutreachError("INVALID_MOVE", 409, "Este contacto ya cambió de estado. Recargá la bandeja.");
}

export async function markContacted(actor: Actor, raw: Record<string, unknown>, now = new Date()): Promise<void> {
  if (!(CHANNELS as readonly unknown[]).includes(raw.channel)) throw new OutreachError("INVALID_CHANNEL", 400, "Indicá por dónde lo contactaste");
  const row = await getRow(raw.id);
  requireMove(row, "contacted");
  await change(row, {
    status: "contacted",
    channel: raw.channel,
    contacted_at: now.toISOString(),
    contacted_by: actor.userId,
    followup_on: followupDate(todayAr(now)),
  });
}

export async function markFollowedUp(id: unknown, now = new Date()): Promise<void> {
  const row = await getRow(id);
  if (row.status !== "contacted" || row.followup_at) throw new OutreachError("ALREADY_FOLLOWED_UP", 409, "Ya se le hizo el único seguimiento");
  await change(row, { followup_at: now.toISOString() });
}

/** Deshacer, descartar o anotar que no le interesa. */
export async function setOutcome(raw: Record<string, unknown>): Promise<void> {
  const to = raw.status;
  if (to !== "pending" && to !== "discarded" && to !== "not_interested") throw new OutreachError("INVALID_STATUS", 400, "Estado inválido");
  const row = await getRow(raw.id);
  requireMove(row, to);
  if (to === "pending" && row.followup_at) throw new OutreachError("INVALID_MOVE", 409, "Ya se le hizo el seguimiento: no se puede deshacer");
  await change(row, to === "pending" ? { status: to, channel: null, contacted_at: null, contacted_by: null, followup_on: null } : { status: to });
}

/** Contestó con interés: pasa a Prospectos con lo que se sabe. */
export async function markReplied(actor: Actor, raw: Record<string, unknown>): Promise<{ prospectId: string }> {
  const row = await getRow(raw.id);
  requireMove(row, "replied");
  // Primero se reserva: con dos clics no se crean dos prospectos.
  await change(row, { status: "replied" });
  try {
    const answer = typeof raw.notes === "string" ? raw.notes.trim() : "";
    const prospect = await saveProspect(
      {
        name: row.name,
        phone: row.phone,
        altContact: row.ig_handle ? `@${row.ig_handle} (Instagram)` : null,
        projectTitle: `Primer contacto: ${row.category}`,
        source: row.channel === "instagram" ? "instagram" : "seller",
        interestLevel: raw.interestLevel ?? null,
        notes: [
          `Contactado por ${CHANNEL_LABEL[row.channel ?? mainChannel(row)]} desde Primer contacto.`,
          `Rubro: ${row.category}${row.city ? ` · Localidad: ${row.city}` : ""}`,
          answer ? `\n${answer}` : null,
        ]
          .filter(Boolean)
          .join("\n"),
      },
      actor.userId
    );
    const { error } = await getSupabaseAdmin().from("outreach_contacts").update({ prospect_id: prospect.id }).eq("id", row.id);
    if (error) console.error("[outreach] no se pudo vincular el prospecto", error.message);
    return { prospectId: prospect.id };
  } catch (error) {
    await getSupabaseAdmin().from("outreach_contacts").update({ status: row.status }).eq("id", row.id).eq("status", "replied");
    throw error;
  }
}

// ── Aviso de la mañana ────────────────────────────────────────────────────────

const NOTIFY_FROM_HOUR = 9;

/** Cron frecuente: los días hábiles desde las 9 avisa una vez, a quien lo pidió, qué hay para hacer. */
export async function runOutreachReminder(now = new Date()): Promise<{ sent: number }> {
  const today = todayAr(now);
  if (isWeekend(today) || hourAr(now) < NOTIFY_FROM_HOUR) return { sent: 0 };
  const settings = await loadSettings();
  if (!settings.notify_user_ids.length || settings.notified_on === today) return { sent: 0 };
  await prepareToday(settings, today);

  const supabase = getSupabaseAdmin();
  const count = () => supabase.from("outreach_contacts").select("id", { count: "exact", head: true });
  const [fresh, followups] = await Promise.all([
    count().eq("assigned_on", today).eq("status", "pending"),
    count().eq("status", "contacted").is("followup_at", null).lte("followup_on", today),
  ]);
  if (fresh.error) throw fresh.error;
  if (followups.error) throw followups.error;

  // Se marca antes de avisar: si el cron se superpone, sale una sola vez.
  const { data, error } = await supabase
    .from("outreach_settings")
    .update({ notified_on: today })
    .eq("id", 1)
    .or(`notified_on.is.null,notified_on.lt.${today}`)
    .select("id");
  if (error) throw error;
  if (!data?.length || !(fresh.count || followups.count)) return { sent: 0 };

  const lines = [
    fresh.count ? `${fresh.count} para contactar` : null,
    followups.count ? `${followups.count} para hacer seguimiento` : null,
  ].filter(Boolean);
  const message = {
    subject: `Primer contacto: ${lines.join(" y ")}`,
    text: `📇 Primer contacto de hoy: ${lines.join(" y ")}. Los mensajes ya están escritos.\n${notify.panelUrl.replace(/\/$/, "")}/admin#contactos`,
  };
  const results = await Promise.all(settings.notify_user_ids.map((id) => notifyUser(id, "outreach", message)));
  return { sent: results.filter(Boolean).length };
}
