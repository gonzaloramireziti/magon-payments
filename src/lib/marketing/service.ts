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

export async function updateIdea(id: unknown, body: Record<string, unknown>): Promise<Idea> {
  const row = await load(id);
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
  const { error } = await table().delete().eq("id", row.id);
  if (error) throw error;
  if (row.video_path) await getSupabaseAdmin().storage.from(BUCKET).remove([row.video_path]);
}

function checkCaption(idea: { caption: string; hashtags: string[]; credits: string | null }): string {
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
}

/** URL firmada para subir el video directo al almacenamiento (Vercel no acepta archivos grandes). */
export async function uploadUrl(id: unknown): Promise<{ url: string; path: string }> {
  const row = await load(id);
  assertProducible(row);
  const { data, error } = await getSupabaseAdmin().storage.from(BUCKET).createSignedUploadUrl(`${row.id}/${crypto.randomUUID()}.mp4`);
  if (error) throw error;
  return { url: data.signedUrl, path: data.path };
}

export async function attachVideo(body: Record<string, unknown>): Promise<Idea> {
  const row = await load(body.id);
  assertProducible(row);
  const path = typeof body.path === "string" ? body.path : "";
  const file = path.slice(row.id.length + 1);
  if (!path.startsWith(`${row.id}/`) || !/^[0-9a-f-]{36}\.mp4$/.test(file)) {
    throw new MarketingError("INVALID_PATH", 400, "El video no corresponde a esta idea");
  }
  const { data, error } = await getSupabaseAdmin().storage.from(BUCKET).list(row.id, { search: file });
  if (error) throw error;
  if (!data?.length) throw new MarketingError("MISSING_VIDEO", 400, "El video todavía no se subió");
  const credits = typeof body.credits === "string" ? body.credits.trim().slice(0, 500) || null : null;
  checkCaption({ ...row, credits });
  const idea = await change(row.id, row.status, { status: "ready", video_path: path, credits, last_error: null });
  if (row.video_path && row.video_path !== path) await getSupabaseAdmin().storage.from(BUCKET).remove([row.video_path]);
  return idea;
}

/** Aprobación de una persona: manda el video a Instagram, que lo procesa antes de publicarlo. */
export async function approveAndPublish(actor: Actor, id: unknown): Promise<Idea> {
  if (!instagramConfigured()) {
    throw new MarketingError("INSTAGRAM_NOT_CONFIGURED", 503, "Falta conectar Instagram: INSTAGRAM_USER_ID e INSTAGRAM_ACCESS_TOKEN en el servidor.");
  }
  const row = await load(id);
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
