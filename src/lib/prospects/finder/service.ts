import { prospectFinder } from "@/lib/env";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { ProspectError, saveProspect } from "@/lib/prospects/service";
import { CATEGORIES, findCategory, type Category } from "./categories";
import { LOCALITIES, findLocality, type Locality } from "./localities";
import { buildQuery, nextCombos, toCandidates } from "./parse";
import { demoUrl, findProjectType, firstMessage, PROJECT_TYPES, type ProjectType } from "./project-types";
import { getSearchProvider } from "./provider";

/**
 * Buscador de prospectos (migración 019). Busca en la web perfiles de Instagram de comercios por
 * tipo de proyecto × localidad × rubro, los puntúa y los guarda sin repetir cuentas. Desde el panel
 * se abre el perfil, se copia el mensaje con la demo personalizada, se marca como contactado y, si
 * responde, se levanta a Prospectos (crea el prospecto con fuente Instagram). Solo admins.
 *
 * Los mensajes se mandan a mano desde Instagram: la API de Instagram no permite escribirle a quien
 * no interactuó antes con la cuenta.
 */

export const FIND_STATUSES = ["new", "contacted", "discarded", "promoted"] as const;
export type FindStatus = (typeof FIND_STATUSES)[number];

export type ProspectFind = {
  id: string;
  project_type: string;
  ig_handle: string;
  profile_url: string;
  display_name: string | null;
  snippet: string | null;
  locality_id: string;
  category_id: string;
  score: number;
  signals: string[];
  has_solution: boolean;
  status: FindStatus;
  contacted_at: string | null;
  prospect_id: string | null;
  created_at: string;
  updated_at: string;
  /** Derivados para el panel. */
  locality_name: string;
  category_name: string;
  demo_url: string;
  message: string;
};

export type SearchRun = {
  id: string;
  project_type: string;
  locality_id: string;
  category_id: string;
  query: string;
  provider: string;
  results_count: number;
  new_count: number;
  created_at: string;
};

type FindRow = Omit<ProspectFind, "locality_name" | "category_name" | "demo_url" | "message">;

function enrich(row: FindRow): ProspectFind {
  const type = findProjectType(row.project_type) ?? PROJECT_TYPES[0];
  const category = findCategory(row.category_id);
  const name = row.display_name || `@${row.ig_handle}`;
  const demo = demoUrl(prospectFinder.demoBaseUrl, type, { name: row.display_name, category });
  return {
    ...row,
    locality_name: findLocality(row.locality_id)?.name ?? row.locality_id,
    category_name: category?.name ?? row.category_id,
    demo_url: demo,
    message: firstMessage(type, name, demo),
  };
}

function requireType(id: unknown): ProjectType {
  const type = typeof id === "string" ? findProjectType(id) : null;
  if (!type) throw new ProspectError("INVALID_PROJECT_TYPE", 400, "Elegí el tipo de proyecto");
  return type;
}

/** Datos para armar el buscador en el panel. */
export function finderConfig() {
  const provider = getSearchProvider();
  return {
    provider: provider?.name ?? null,
    projectTypes: PROJECT_TYPES.map((t) => ({ id: t.id, label: t.label, demoUrl: demoUrl(prospectFinder.demoBaseUrl, t, {}) })),
    localities: LOCALITIES.map((l) => ({ id: l.id, name: l.name, priority: l.priority })),
    categories: CATEGORIES.map((c) => ({ id: c.id, name: c.name })),
  };
}

export async function listFinds(projectType: string): Promise<{ finds: ProspectFind[]; runs: SearchRun[]; combosDone: number; combosTotal: number }> {
  const supabase = getSupabaseAdmin();
  const [{ data: finds, error }, { data: runs, error: runsError }, { data: combos, error: combosError }] = await Promise.all([
    supabase.from("prospect_finds").select("*").eq("project_type", projectType).order("score", { ascending: false }).order("created_at", { ascending: false }).limit(1000),
    supabase.from("prospect_search_runs").select("*").eq("project_type", projectType).order("created_at", { ascending: false }).limit(20),
    supabase.from("prospect_search_runs").select("locality_id,category_id").eq("project_type", projectType).limit(10000),
  ]);
  if (error) throw error;
  if (runsError) throw runsError;
  if (combosError) throw combosError;
  const done = new Set(((combos ?? []) as Array<{ locality_id: string; category_id: string }>).map((c) => `${c.locality_id}|${c.category_id}`));
  return {
    finds: ((finds ?? []) as FindRow[]).map(enrich),
    runs: (runs ?? []) as SearchRun[],
    combosDone: done.size,
    combosTotal: LOCALITIES.length * CATEGORIES.length,
  };
}

/**
 * Corre una tanda de búsquedas: { projectType, localityId?, categoryId?, batch? }.
 * Sin localidad o rubro, elige las combinaciones menos buscadas (ver nextCombos). Devuelve cuántas
 * cuentas nuevas aparecieron en total.
 */
export async function runSearch(raw: Record<string, unknown>, userId: string | null): Promise<{ runs: SearchRun[]; newCount: number }> {
  const provider = getSearchProvider();
  if (!provider) {
    throw new ProspectError("SEARCH_NOT_CONFIGURED", 503, "Falta configurar el buscador: cargá SERPER_API_KEY o BRAVE_SEARCH_API_KEY.");
  }
  const type = requireType(raw.projectType);
  const localityId = typeof raw.localityId === "string" && raw.localityId ? raw.localityId : null;
  const categoryId = typeof raw.categoryId === "string" && raw.categoryId ? raw.categoryId : null;
  if (localityId && !findLocality(localityId)) throw new ProspectError("INVALID_LOCALITY", 400, "Esa localidad no está en la lista");
  if (categoryId && !findCategory(categoryId)) throw new ProspectError("INVALID_CATEGORY", 400, "Ese rubro no está en la lista");
  const batch = Math.min(5, Math.max(1, Number(raw.batch) || 1));

  const supabase = getSupabaseAdmin();
  const { data: past, error: pastError } = await supabase
    .from("prospect_search_runs")
    .select("locality_id,category_id")
    .eq("project_type", type.id)
    .limit(10000);
  if (pastError) throw pastError;
  const done = ((past ?? []) as Array<{ locality_id: string; category_id: string }>).map((r) => ({ localityId: r.locality_id, categoryId: r.category_id }));
  const combos = nextCombos(LOCALITIES, CATEGORIES, done, batch, { localityId, categoryId });

  const runs: SearchRun[] = [];
  let newCount = 0;
  for (const { locality, category } of combos) {
    const run = await searchCombo(type, locality, category, provider, userId);
    runs.push(run);
    newCount += run.new_count;
  }
  return { runs, newCount };
}

async function searchCombo(
  type: ProjectType,
  locality: Locality,
  category: Category,
  provider: NonNullable<ReturnType<typeof getSearchProvider>>,
  userId: string | null
): Promise<SearchRun> {
  const supabase = getSupabaseAdmin();
  const query = buildQuery(type, category, locality);
  const hits = await provider.search(query, 1);
  const candidates = toCandidates(type, hits, locality);

  const { data: run, error: runError } = await supabase
    .from("prospect_search_runs")
    .insert({
      project_type: type.id,
      locality_id: locality.id,
      category_id: category.id,
      query,
      provider: provider.name,
      results_count: candidates.length,
      new_count: 0,
      created_by: userId,
    })
    .select("*")
    .single();
  if (runError) throw runError;

  let inserted = 0;
  if (candidates.length) {
    const { data, error } = await supabase
      .from("prospect_finds")
      .upsert(
        candidates.map((c) => ({
          project_type: type.id,
          ig_handle: c.handle,
          profile_url: c.profileUrl,
          display_name: c.displayName,
          snippet: c.snippet,
          locality_id: locality.id,
          category_id: category.id,
          score: c.score,
          signals: c.signals,
          has_solution: c.hasSolution,
          search_run_id: run.id,
        })),
        // Una cuenta que ya apareció en otra búsqueda no se pisa (ni su estado ni sus datos).
        { onConflict: "ig_handle", ignoreDuplicates: true }
      )
      .select("id");
    if (error) throw error;
    inserted = data?.length ?? 0;
    await supabase.from("prospect_search_runs").update({ new_count: inserted }).eq("id", run.id);
  }
  return { ...(run as SearchRun), new_count: inserted };
}

/** Cambia el estado: contactado, descartado o de vuelta a nuevo. Levantar a Prospectos va por promote. */
export async function setFindStatus(id: string, status: unknown): Promise<ProspectFind> {
  if (status !== "new" && status !== "contacted" && status !== "discarded") {
    throw new ProspectError("INVALID_STATUS", 400, "Estado inválido");
  }
  const values: Record<string, unknown> = { status };
  if (status === "contacted") values.contacted_at = new Date().toISOString();
  if (status === "new") values.contacted_at = null;
  const { data, error } = await getSupabaseAdmin()
    .from("prospect_finds")
    .update(values)
    .eq("id", id)
    .neq("status", "promoted")
    .select("*")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new ProspectError("NOT_FOUND", 404, "No existe o ya está en Prospectos");
  return enrich(data as FindRow);
}

/** Levanta la cuenta a Prospectos: { id, notes?, interestLevel?, phone? }. Devuelve el id del prospecto. */
export async function promoteFind(raw: Record<string, unknown>, userId: string | null): Promise<{ prospectId: string; find: ProspectFind }> {
  const id = typeof raw.id === "string" ? raw.id : "";
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.from("prospect_finds").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) throw new ProspectError("NOT_FOUND", 404, "No se encontró la cuenta");
  const find = enrich(data as FindRow);
  if (find.prospect_id) throw new ProspectError("ALREADY_PROMOTED", 409, "Esta cuenta ya está en Prospectos");
  const type = findProjectType(find.project_type) ?? PROJECT_TYPES[0];

  const extra = typeof raw.notes === "string" && raw.notes.trim() ? `\n\n${raw.notes.trim()}` : "";
  const prospect = await saveProspect(
    {
      name: find.display_name || `@${find.ig_handle}`,
      phone: typeof raw.phone === "string" ? raw.phone : null,
      altContact: `@${find.ig_handle} (Instagram)`,
      projectTitle: type.projectTitle,
      source: "instagram",
      interestLevel: raw.interestLevel ?? null,
      notes: [
        `Encontrado con el buscador de prospectos (${type.label}).`,
        `Rubro: ${find.category_name} · Localidad: ${find.locality_name}`,
        `Perfil: ${find.profile_url}`,
        `Demo enviada: ${find.demo_url}`,
        find.signals.length ? `Señales: ${find.signals.join(", ")}` : null,
      ]
        .filter(Boolean)
        .join("\n") + extra,
    },
    userId
  );

  const { data: updated, error: updateError } = await supabase
    .from("prospect_finds")
    .update({ status: "promoted", prospect_id: prospect.id, contacted_at: find.contacted_at ?? new Date().toISOString() })
    .eq("id", id)
    .select("*")
    .single();
  if (updateError) throw updateError;
  return { prospectId: prospect.id, find: enrich(updated as FindRow) };
}
