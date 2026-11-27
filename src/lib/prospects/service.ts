import { getSupabaseAdmin } from "@/lib/supabase/admin";

/**
 * Prospectos (migración 016): personas interesadas en un desarrollo, antes de entrar a Ventas.
 * Se cargan con teléfono u otro medio de contacto (uno de los dos es obligatorio), el título del
 * proyecto, observaciones, nivel de interés (opcional) y de dónde vino el contacto.
 * «Pasar a Ventas» crea un lead con esos datos. Solo admins.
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

type Row = Omit<Prospect, "referred_by_name" | "created_by_name"> & {
  clients: { name: string } | null;
  admin_users: { name: string } | null;
};

const SELECT = "*,clients:referred_by_client_id(name),admin_users:created_by(name)";

function toProspect(row: Row): Prospect {
  const { clients, admin_users, ...rest } = row;
  return { ...rest, referred_by_name: clients?.name ?? null, created_by_name: admin_users?.name ?? null };
}

export async function listProspects(): Promise<Prospect[]> {
  const { data, error } = await getSupabaseAdmin()
    .from("prospects")
    .select(SELECT)
    .order("created_at", { ascending: false })
    .limit(1000);
  if (error) throw error;
  return ((data ?? []) as unknown as Row[]).map(toProspect);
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
  return { leadId: lead.id as string };
}
