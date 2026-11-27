import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { parseMeeting, type MeetingFields } from "@/lib/agenda/meeting";

/**
 * Prospectos (migración 016): personas interesadas en un desarrollo, antes de entrar a Ventas.
 * Se cargan con teléfono u otro medio de contacto (uno de los dos es obligatorio), el título del
 * proyecto, observaciones, nivel de interés (opcional) y de dónde vino el contacto.
 * «Pasar a Ventas» crea un lead con esos datos. Las reuniones (migración 017) se guardan en la agenda
 * de quien las carga, atadas al prospecto: le avisa a la hora y aparecen en Mi día. Solo admins.
 */

export class ProspectError extends Error {
  code: string;
  statusCode: number;
  constructor(code: string, statusCode: number, message: string) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}

export const PROSPECT_SOURCES = ["referral", "instagram", "web", "facebook", "seller"] as const;
export type ProspectSource = (typeof PROSPECT_SOURCES)[number];
export const SOURCE_LABEL: Record<ProspectSource, string> = {
  referral: "Recomendado por un cliente",
  instagram: "Instagram",
  web: "Web",
  facebook: "Facebook",
  seller: "Vendedor",
};

export const INTEREST_LEVELS = ["low", "medium", "high"] as const;
export type InterestLevel = (typeof INTEREST_LEVELS)[number];
export const INTEREST_LABEL: Record<InterestLevel, string> = { low: "Bajo", medium: "Medio", high: "Alto" };

export type Prospect = {
  id: string;
  name: string;
  phone: string | null;
  alt_contact: string | null;
  project_title: string;
  notes: string | null;
  interest_level: InterestLevel | null;
  source: ProspectSource;
  referred_by_client_id: string | null;
  referred_by_name: string | null;
  lead_id: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
  updated_at: string;
  /** La próxima reunión pendiente (o la vencida sin tildar), si hay. */
  next_meeting: { id: string; due_at: string } | null;
};

export type ProspectMeeting = MeetingFields & {
  id: string;
  title: string;
  due_at: string;
  notes: string | null;
  done_at: string | null;
  user_id: string;
  user_name: string | null;
};

function text(value: unknown, max = 300): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().slice(0, max);
  return trimmed || null;
}

/**
 * Valida lo que llega del panel y lo pasa a columnas. Con `current` (edición) solo toca lo que vino,
 * pero la regla «teléfono u otro contacto» se evalúa sobre cómo queda el registro completo.
 */
export function parseProspect(
  raw: Record<string, unknown>,
  current?: { phone: string | null; alt_contact: string | null } | null
): Record<string, unknown> {
  const isNew = !current;
  const values: Record<string, unknown> = {};

  if (isNew || raw.name !== undefined) {
    const name = text(raw.name, 200);
    if (!name) throw new ProspectError("MISSING_NAME", 400, "Falta el nombre del cliente");
    values.name = name;
  }
  if (isNew || raw.projectTitle !== undefined) {
    const title = text(raw.projectTitle, 200);
    if (!title) throw new ProspectError("MISSING_TITLE", 400, "Falta el título del proyecto");
    values.project_title = title;
  }
  if (isNew || raw.phone !== undefined) values.phone = text(raw.phone, 60);
  if (isNew || raw.altContact !== undefined) values.alt_contact = text(raw.altContact, 200);
  const phone = "phone" in values ? values.phone : current?.phone ?? null;
  const altContact = "alt_contact" in values ? values.alt_contact : current?.alt_contact ?? null;
  if (!phone && !altContact) {
    throw new ProspectError("MISSING_CONTACT", 400, "Cargá un teléfono u otro medio de contacto");
  }

  if (raw.notes !== undefined) values.notes = text(raw.notes, 5000);

  if (raw.interestLevel !== undefined) {
    if (raw.interestLevel === null || raw.interestLevel === "") values.interest_level = null;
    else if ((INTEREST_LEVELS as readonly string[]).includes(raw.interestLevel as string)) values.interest_level = raw.interestLevel;
    else throw new ProspectError("INVALID_INTEREST", 400, "Nivel de interés inválido");
  }

  if (isNew || raw.source !== undefined) {
    if (!(PROSPECT_SOURCES as readonly string[]).includes(raw.source as string)) {
      throw new ProspectError("INVALID_SOURCE", 400, "Elegí la fuente del contacto");
    }
    values.source = raw.source;
  }
  if (raw.referredByClientId !== undefined) {
    values.referred_by_client_id = typeof raw.referredByClientId === "string" && raw.referredByClientId ? raw.referredByClientId : null;
  }
  // El cliente que recomendó solo tiene sentido si la fuente es «recomendado».
  if (values.source !== undefined && values.source !== "referral") values.referred_by_client_id = null;
  return values;
}

type Row = Omit<Prospect, "referred_by_name" | "created_by_name" | "next_meeting"> & {
  clients: { name: string } | null;
  admin_users: { name: string } | null;
};

const SELECT = "*,clients:referred_by_client_id(name),admin_users:created_by(name)";

function toProspect(row: Row): Prospect {
  const { clients, admin_users, ...rest } = row;
  return { ...rest, referred_by_name: clients?.name ?? null, created_by_name: admin_users?.name ?? null, next_meeting: null };
}

export async function listProspects(): Promise<Prospect[]> {
  const { data, error } = await getSupabaseAdmin()
    .from("prospects")
    .select(SELECT)
    .order("created_at", { ascending: false })
    .limit(1000);
  if (error) throw error;
  const prospects = ((data ?? []) as unknown as Row[]).map(toProspect);

  // Próxima reunión de cada uno. Sin la migración 017 simplemente no hay.
  const { data: meetings } = await getSupabaseAdmin()
    .from("reminders")
    .select("id,prospect_id,due_at")
    .not("prospect_id", "is", null)
    .is("done_at", null)
    .order("due_at", { ascending: true })
    .limit(2000);
  const next = new Map<string, { id: string; due_at: string }>();
  for (const m of (meetings ?? []) as Array<{ id: string; prospect_id: string; due_at: string }>) {
    if (!next.has(m.prospect_id)) next.set(m.prospect_id, { id: m.id, due_at: m.due_at });
  }
  return prospects.map((p) => ({ ...p, next_meeting: next.get(p.id) ?? null }));
}

export async function saveProspect(raw: Record<string, unknown>, userId: string | null): Promise<Prospect> {
  const supabase = getSupabaseAdmin();
  const id = typeof raw.id === "string" && raw.id ? raw.id : null;
  let current: { phone: string | null; alt_contact: string | null } | null = null;
  if (id) {
    const { data, error } = await supabase.from("prospects").select("phone,alt_contact").eq("id", id).maybeSingle();
    if (error) throw error;
    if (!data) throw new ProspectError("NOT_FOUND", 404, "Prospecto no encontrado");
    current = data;
  }
  const values = parseProspect(raw, current);
  if (!id) values.created_by = userId;
  const query = id ? supabase.from("prospects").update(values).eq("id", id) : supabase.from("prospects").insert(values);
  const { data, error } = await query.select(SELECT).single();
  if (error) throw error;
  return toProspect(data as unknown as Row);
}

export async function deleteProspect(id: string): Promise<void> {
  const { error } = await getSupabaseAdmin().from("prospects").delete().eq("id", id);
  if (error) throw error;
}

/** Arma las notas del lead a partir del prospecto (función pura, se prueba aparte). */
export function leadNotesFor(p: Pick<Prospect, "project_title" | "alt_contact" | "interest_level" | "referred_by_name" | "notes">): string {
  return [
    `Proyecto: ${p.project_title}`,
    p.alt_contact ? `Otro contacto: ${p.alt_contact}` : null,
    p.interest_level ? `Interés: ${INTEREST_LABEL[p.interest_level]}` : null,
    p.referred_by_name ? `Recomendado por: ${p.referred_by_name}` : null,
    p.notes ? `\n${p.notes}` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

// Cómo se llama cada fuente en el «Origen» de Ventas.
const LEAD_SOURCE: Record<ProspectSource, string> = {
  referral: "Referido",
  instagram: "Instagram",
  web: "Web",
  facebook: "Facebook",
  seller: "Vendedor",
};

/** Prospecto → Ventas: crea un lead en etapa «Nuevo» y lo deja vinculado. Devuelve el id del lead. */
export async function sendToSales(id: string, userId: string | null): Promise<{ leadId: string }> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.from("prospects").select(SELECT).eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) throw new ProspectError("NOT_FOUND", 404, "Prospecto no encontrado");
  const prospect = toProspect(data as unknown as Row);
  if (prospect.lead_id) throw new ProspectError("ALREADY_IN_SALES", 409, "Este prospecto ya está en Ventas");

  const email = prospect.alt_contact && /^[^\s@]+@[^\s@]+$/.test(prospect.alt_contact) ? prospect.alt_contact.toLowerCase() : null;
  const { data: lead, error: leadError } = await supabase
    .from("leads")
    .insert({
      company: prospect.name,
      contact_name: prospect.name,
      phone: prospect.phone,
      email,
      source: LEAD_SOURCE[prospect.source],
      stage: "new",
      notes: leadNotesFor(prospect),
      owner_id: userId,
    })
    .select("id")
    .single();
  if (leadError) throw leadError;

  const { error: updateError } = await supabase.from("prospects").update({ lead_id: lead.id }).eq("id", id);
  if (updateError) throw updateError;
  // Sus reuniones quedan también atadas al lead, para verlas desde Ventas y la agenda.
  await supabase.from("reminders").update({ lead_id: lead.id }).eq("prospect_id", id);
  return { leadId: lead.id as string };
}

// ── Reuniones (migración 017) ─────────────────────────────────────────────────

const MEETING_SELECT = "id,title,due_at,notes,done_at,user_id,meeting_mode,location,platform,meeting_url,admin_users(name)";

type MeetingRow = Omit<ProspectMeeting, "user_name"> & { admin_users: { name: string } | null };

function toMeeting(row: MeetingRow): ProspectMeeting {
  const { admin_users, ...rest } = row;
  return { ...rest, user_name: admin_users?.name ?? null };
}

/** Todas las reuniones del prospecto (de cualquier usuario), de la más nueva a la más vieja. */
export async function listMeetings(prospectId: string): Promise<ProspectMeeting[]> {
  const { data, error } = await getSupabaseAdmin()
    .from("reminders")
    .select(MEETING_SELECT)
    .eq("prospect_id", prospectId)
    .order("due_at", { ascending: false })
    .limit(100);
  if (error) throw error;
  return ((data ?? []) as unknown as MeetingRow[]).map(toMeeting);
}

/**
 * Crea o edita una reunión: { prospectId, dueAt, meetingMode, location?, platform?, meetingUrl?, notes?, title? }.
 * Se crea en la agenda de quien la carga; editarla no cambia de quién es.
 */
export async function saveMeeting(raw: Record<string, unknown>, userId: string | null): Promise<ProspectMeeting> {
  const supabase = getSupabaseAdmin();
  const id = typeof raw.id === "string" && raw.id ? raw.id : null;
  const values: Record<string, unknown> = {};

  if (!id || raw.dueAt !== undefined) {
    const due = typeof raw.dueAt === "string" ? Date.parse(raw.dueAt) : NaN;
    if (Number.isNaN(due)) throw new ProspectError("INVALID_DATE", 400, "Falta el día y la hora de la reunión");
    values.due_at = new Date(due).toISOString();
    values.notified_at = null;
  }
  if (!id || raw.meetingMode !== undefined) {
    if (raw.meetingMode !== "in_person" && raw.meetingMode !== "virtual") {
      throw new ProspectError("INVALID_MODE", 400, "Elegí si la reunión es presencial o virtual");
    }
    Object.assign(values, parseMeeting(raw));
  }
  if (raw.notes !== undefined) values.notes = text(raw.notes, 2000);
  if (raw.title !== undefined && text(raw.title, 200)) values.title = text(raw.title, 200);
  if (raw.done !== undefined) values.done_at = raw.done === true ? new Date().toISOString() : null;

  if (id) {
    const { data, error } = await supabase.from("reminders").update(values).eq("id", id).not("prospect_id", "is", null).select(MEETING_SELECT).maybeSingle();
    if (error) throw error;
    if (!data) throw new ProspectError("NOT_FOUND", 404, "Esa reunión no existe");
    return toMeeting(data as unknown as MeetingRow);
  }

  if (!userId) throw new ProspectError("NEEDS_USER", 403, "El acceso de emergencia no tiene agenda: entrá con tu usuario.");
  const prospectId = typeof raw.prospectId === "string" ? raw.prospectId : "";
  const { data: prospect, error: prospectError } = await supabase.from("prospects").select("name,lead_id").eq("id", prospectId).maybeSingle();
  if (prospectError) throw prospectError;
  if (!prospect) throw new ProspectError("NOT_FOUND", 404, "Prospecto no encontrado");

  const { data, error } = await supabase
    .from("reminders")
    .insert({
      title: `Reunión con ${prospect.name}`.slice(0, 200),
      ...values,
      kind: "meeting",
      user_id: userId,
      prospect_id: prospectId,
      lead_id: prospect.lead_id,
    })
    .select(MEETING_SELECT)
    .single();
  if (error) throw error;
  return toMeeting(data as unknown as MeetingRow);
}

export async function deleteMeeting(id: string): Promise<void> {
  const { error } = await getSupabaseAdmin().from("reminders").delete().eq("id", id).not("prospect_id", "is", null);
  if (error) throw error;
}
