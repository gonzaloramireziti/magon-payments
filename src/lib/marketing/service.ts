import type { Actor } from "@/lib/admin/access";
import { anthropicKeyFor } from "@/lib/integrations/service";
import { generateIdeas } from "@/lib/marketing/generate";
import { createReel, instagramConfigured, publishReel, reelPermalink, reelStatus } from "@/lib/marketing/instagram";
import { canMove, fullCaption, MAX_CAPTION, MarketingError, parseIdea, type Idea, type IdeaStatus, type Scene } from "@/lib/marketing/rules";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

const BUCKET = "marketing-videos";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Si un intento de publicar quedó a medias, recién después de esto se puede reintentar. */
const CLAIM_MS = 2 * 60_000;

type Row = {
  id: string;
  title: string;
  scenes: Scene[];
  caption: string;
  hashtags: string[];
  facts: string[];
  status: IdeaStatus;
  video_path: string | null;
  credits: string | null;
  ig_container_id: string | null;
  publish_claimed_at: string | null;
  permalink: string | null;
  published_at: string | null;
  approved_by_name: string | null;
  last_error: string | null;
  // De la migración 023: faltan si todavía no se corrió.
  animation_run?: string | null;
  animation_look?: string | null;
  animation_started_at?: string | null;
  created_at: string;
  updated_at: string;
};

const table = () => getSupabaseAdmin().from("marketing_ideas");

function videoUrl(path: string): string {
  return getSupabaseAdmin().storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}

function toIdea(row: Row): Idea {
  return {
    id: row.id,
    title: row.title,
    scenes: row.scenes,
    caption: row.caption,
    hashtags: row.hashtags,
    facts: row.facts,
    status: row.status,
    videoUrl: row.video_path ? videoUrl(row.video_path) : null,
    credits: row.credits,
    permalink: row.permalink,
    publishedAt: row.published_at,
    approvedBy: row.approved_by_name,
    lastError: row.last_error,
    createdAt: row.created_at,
    animation: row.animation_run ? { look: row.animation_look ?? "", startedAt: row.animation_started_at ?? row.updated_at } : null,
  };
}

async function load(id: unknown): Promise<Row> {
  if (typeof id !== "string" || !UUID.test(id)) throw new MarketingError("INVALID_ID", 400, "Identificador inválido");
  const { data, error } = await table().select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) throw new MarketingError("NOT_FOUND", 404, "Esa idea no existe");
  return data as Row;
}

/** Actualiza solo si sigue en el estado esperado; si otro lo cambió antes, avisa. */
async function change(id: string, from: IdeaStatus, changes: Partial<Row>): Promise<Idea> {
  const { data, error } = await table().update(changes).eq("id", id).eq("status", from).select("*").maybeSingle();
  if (error) throw error;
  if (!data) throw new MarketingError("CHANGED", 409, "La idea cambió mientras tanto. Actualizá y probá de nuevo.");
  return toIdea(data as Row);
}

export async function listIdeas(status?: string | null): Promise<Idea[]> {
  let query = table().select("*").order("created_at", { ascending: false }).limit(200);
  if (status) query = query.eq("status", status);
  const { data, error } = await query;
  if (error) throw error;
  return ((data ?? []) as Row[]).map(toIdea);
}

export async function getIdea(id: unknown): Promise<Idea> {
  return toIdea(await load(id));
}

async function insertIdeas(actor: Actor, ideas: ReturnType<typeof parseIdea>[], status: IdeaStatus): Promise<Idea[]> {
  const { data, error } = await table()
    .insert(ideas.map((idea) => ({ ...idea, status, created_by: actor.userId })))
    .select("*");
  if (error) throw error;
  return ((data ?? []) as Row[]).map(toIdea);
}

export async function createIdea(actor: Actor, body: Record<string, unknown>): Promise<Idea> {
  const [idea] = await insertIdeas(actor, [parseIdea(body)], "idea");
  return idea;
}

export async function generate(actor: Actor, body: Record<string, unknown>): Promise<Idea[]> {
  if (!actor.userId) throw new MarketingError("NEEDS_USER", 403, "Entrá con tu usuario: las ideas usan tu API key de Anthropic.");
  const topic = typeof body.topic === "string" ? body.topic.trim().slice(0, 500) : "";
  const count = Math.min(5, Math.max(1, Math.round(Number(body.count)) || 3));
  const { data, error } = await table().select("title").order("created_at", { ascending: false }).limit(60);
  if (error) throw error;
  const apiKey = await anthropicKeyFor(actor.userId);
  const ideas = await generateIdeas(apiKey, { topic, count, existing: (data ?? []).map((r) => r.title as string) });
  return insertIdeas(actor, ideas, "idea");
}

function assertNotAnimating(row: Row) {
  if (row.animation_run) throw new MarketingError("ANIMATING", 409, "Se está haciendo su video animado: esperá a que termine o cancelalo");
}

export async function updateIdea(id: unknown, body: Record<string, unknown>): Promise<Idea> {
  const row = await load(id);
  assertNotAnimating(row);
  if (body.status !== undefined) {
    const to = body.status as IdeaStatus;
    if (!canMove(row.status, to)) throw new MarketingError("INVALID_STATUS", 400, "No se puede pasar a ese estado");
    return change(row.id, row.status, { status: to, last_error: null });
  }
  if (row.status === "publishing" || row.status === "published") {
    throw new MarketingError("LOCKED", 409, "Ya se publicó o se está publicando: no se puede editar");
  }
  const content = parseIdea({ ...row, ...body });
  checkCaption({ ...content, credits: row.credits });
  return change(row.id, row.status, content);
}

export async function deleteIdea(id: unknown): Promise<void> {
  const row = await load(id);
  if (row.status === "publishing") throw new MarketingError("LOCKED", 409, "Se está publicando: esperá a que termine");
  assertNotAnimating(row);
  const { error } = await table().delete().eq("id", row.id);
  if (error) throw error;
  if (row.video_path) await getSupabaseAdmin().storage.from(BUCKET).remove([row.video_path]);
}

export function checkCaption(idea: { caption: string; hashtags: string[]; credits: string | null }): string {
  const caption = fullCaption(idea);
  if (caption.length > MAX_CAPTION) {
    throw new MarketingError("CAPTION_TOO_LONG", 400, `El texto con hashtags y créditos puede tener hasta ${MAX_CAPTION} caracteres`);
  }
  return caption;
}

function assertProducible(row: Row) {
  if (row.status !== "selected" && row.status !== "ready") {
    throw new MarketingError("NOT_SELECTED", 409, "Primero pasá la idea a «Para producir» en el panel");
  }
  assertNotAnimating(row);
}

/** Idea lista para armar su video; `remake` si ya tuvo uno. */
export async function producible(id: unknown): Promise<{ idea: Idea; remake: boolean }> {
  const row = await load(id);
  assertProducible(row);
  return { idea: toIdea(row), remake: row.video_path !== null };
}

export async function noteError(id: string, message: string): Promise<void> {
  const { error } = await table().update({ last_error: message }).eq("id", id).in("status", ["selected", "ready"]);
  if (error) throw error;
}

/** Guarda el video terminado, reemplaza al anterior y deja la idea lista para aprobar. */
export async function storeVideo(id: string, video: Buffer, credits: string | null): Promise<Idea> {
  const row = await load(id);
  assertProducible(row);
  checkCaption({ ...row, credits });
  const files = getSupabaseAdmin().storage.from(BUCKET);
  const path = `${row.id}/${crypto.randomUUID()}.mp4`;
  const { error } = await files.upload(path, video, { contentType: "video/mp4" });
  if (error) throw error;
  let idea: Idea;
  try {
    idea = await change(row.id, row.status, { status: "ready", video_path: path, credits, last_error: null });
  } catch (error) {
    await files.remove([path]);
    throw error;
  }
  if (row.video_path) await files.remove([row.video_path]);
  return idea;
}

export type AnimationRun = { id: string; run: string; startedAt: number };

const runPath = ({ id, run }: AnimationRun) => `${id}/${run}.mp4`;

function runOf(row: Row): AnimationRun | null {
  if (!row.animation_run) return null;
  return { id: row.id, run: row.animation_run, startedAt: new Date(row.animation_started_at ?? row.updated_at).getTime() };
}

/** Reserva la idea para animarla: un doble clic no paga dos videos. */
export async function claimAnimation(id: string, look: string): Promise<{ idea: Idea; run: AnimationRun }> {
  const { data, error } = await table()
    .update({ animation_run: crypto.randomUUID(), animation_look: look, animation_started_at: new Date().toISOString(), last_error: null })
    .eq("id", id)
    .in("status", ["selected", "ready"])
    .is("animation_run", null)
    .select("*")
    .maybeSingle();
  // Falta la columna: 42703 de Postgres o PGRST204 de la API de Supabase.
  if (error && ["42703", "PGRST204"].includes(error.code)) throw new MarketingError("MIGRATION_MISSING", 503, "Falta correr la migración 023");
  if (error) throw error;
  if (!data) throw new MarketingError("CHANGED", 409, "La idea cambió mientras tanto. Actualizá y probá de nuevo.");
  return { idea: toIdea(data as Row), run: runOf(data as Row)! };
}

export async function animationOf(id: unknown): Promise<{ idea: Idea; run: AnimationRun | null }> {
  const row = await load(id);
  return { idea: toIdea(row), run: runOf(row) };
}

export async function listAnimating(): Promise<string[]> {
  const { data, error } = await table().select("id").not("animation_run", "is", null).limit(20);
  if (error) throw error;
  return (data ?? []).map((row) => row.id as string);
}

const NO_ANIMATION = { animation_run: null, animation_look: null, animation_started_at: null };

/** Termina la animación sin video. Si otro pedido ya la terminó, no toca nada. */
export async function dropAnimation({ id, run }: AnimationRun, message: string | null): Promise<Idea> {
  const { error } = await table().update({ ...NO_ANIMATION, last_error: message }).eq("id", id).eq("animation_run", run);
  if (error) throw error;
  return getIdea(id);
}

/** Dirección de un solo uso para que la máquina suba el video terminado, sin darle claves. */
export async function animationUploadUrl(run: AnimationRun): Promise<string> {
  const { data, error } = await getSupabaseAdmin().storage.from(BUCKET).createSignedUploadUrl(runPath(run));
  if (error) throw error;
  return data.signedUrl;
}

/** Si la máquina ya subió el video, lo deja listo para aprobar; si no, devuelve null. */
export async function collectAnimation(run: AnimationRun, credits: string): Promise<Idea | null> {
  const files = getSupabaseAdmin().storage.from(BUCKET);
  const { data: found, error: listError } = await files.list(run.id, { search: `${run.run}.mp4` });
  if (listError) throw listError;
  if (!found?.length) return null;
  const { video_path: previous } = await load(run.id);
  const { data, error } = await table()
    .update({ ...NO_ANIMATION, status: "ready", video_path: runPath(run), credits, last_error: null })
    .eq("id", run.id)
    .eq("animation_run", run.run)
    .select("*")
    .maybeSingle();
  if (error) throw error;
  if (!data) return getIdea(run.id);
  if (previous) await files.remove([previous]);
  return toIdea(data as Row);
}

/** Dirección temporal del motor de animación, que vive en un espacio privado. */
export async function engineUrl(): Promise<string> {
  const { data, error } = await getSupabaseAdmin().storage.from("marketing-engine").createSignedUrl("motor.tar.gz", 20 * 60);
  if (error || !data) {
    throw new MarketingError("ENGINE_MISSING", 503, "Falta el motor de animación: subí motor.tar.gz al espacio «marketing-engine» de Supabase (lo crea la migración 023).");
  }
  return data.signedUrl;
}

/** Aprobación de una persona: manda el video a Instagram, que lo procesa antes de publicarlo. */
export async function approveAndPublish(actor: Actor, id: unknown): Promise<Idea> {
  if (!instagramConfigured()) {
    throw new MarketingError("INSTAGRAM_NOT_CONFIGURED", 503, "Falta conectar Instagram: INSTAGRAM_USER_ID e INSTAGRAM_ACCESS_TOKEN en el servidor.");
  }
  const row = await load(id);
  assertNotAnimating(row);
  if (row.status !== "ready" || !row.video_path) throw new MarketingError("NOT_READY", 409, "El video todavía no está listo");
  const caption = checkCaption(row);
  // El cambio de estado va primero: un doble clic no crea dos publicaciones.
  await change(row.id, "ready", {
    status: "publishing",
    ig_container_id: null,
    publish_claimed_at: null,
    last_error: null,
    approved_by_name: actor.name,
  });
  try {
    const container = await createReel(videoUrl(row.video_path), caption);
    return await change(row.id, "publishing", { ig_container_id: container });
  } catch (error) {
    await change(row.id, "publishing", { status: "ready", last_error: error instanceof Error ? error.message : "No se pudo enviar a Instagram" });
    throw error;
  }
}

/** Avanza una publicación en curso: la publica cuando Instagram terminó de procesarla. */
export async function advancePublishing(id: unknown, now = Date.now()): Promise<Idea> {
  const row = await load(id);
  if (row.status !== "publishing") return toIdea(row);
  if (!row.ig_container_id) {
    // El envío a Instagram se cortó antes de guardar el contenedor: nunca llegó a publicarse.
    if (now - new Date(row.updated_at).getTime() < CLAIM_MS) return toIdea(row);
    return change(row.id, "publishing", { status: "ready", last_error: "El envío a Instagram se interrumpió. Publicalo de nuevo." });
  }
  const { status, detail } = await reelStatus(row.ig_container_id);

  if (status === "ERROR" || status === "EXPIRED") {
    return change(row.id, "publishing", {
      status: "ready",
      last_error: status === "EXPIRED" ? "Instagram descartó el video porque pasaron 24 horas. Publicalo de nuevo." : `Instagram no pudo procesar el video${detail ? `: ${detail}` : ""}`,
    });
  }
  // Se publicó en un intento anterior cuya respuesta se perdió.
  if (status === "PUBLISHED") return change(row.id, "publishing", { status: "published", published_at: new Date(now).toISOString(), last_error: null });
  if (status !== "FINISHED") return toIdea(row);

  // Un solo pedido publica, aunque haya varias pestañas consultando.
  const { data: claimed, error } = await table()
    .update({ publish_claimed_at: new Date(now).toISOString() })
    .eq("id", row.id)
    .eq("status", "publishing")
    .or(`publish_claimed_at.is.null,publish_claimed_at.lt.${new Date(now - CLAIM_MS).toISOString()}`)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!claimed) return toIdea(row);

  let mediaId: string;
  try {
    mediaId = await publishReel(row.ig_container_id);
  } catch (error) {
    // Puede haberse publicado igual: queda en curso y el próximo control mira cómo terminó.
    return change(row.id, "publishing", { last_error: error instanceof Error ? error.message : "Instagram no respondió" });
  }
  const permalink = await reelPermalink(mediaId).catch(() => null);
  return change(row.id, "publishing", { status: "published", published_at: new Date(now).toISOString(), permalink, last_error: null });
}
