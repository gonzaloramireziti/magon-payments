import type { Actor } from "@/lib/admin/access";
import { anthropicKeyFor } from "@/lib/integrations/service";
import { generateIdeas } from "@/lib/marketing/generate";
import { createReel, instagramConfigured, publishReel, reelPermalink, reelStatus } from "@/lib/marketing/instagram";
import { canMove, fullCaption, MAX_CAPTION, MAX_VIDEO_MB, MarketingError, parseIdea, parseSchedule, type Idea, type IdeaStatus, type Scene } from "@/lib/marketing/rules";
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
  scheduled_at?: string | null;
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
    scheduledAt: row.scheduled_at ?? null,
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
    return change(row.id, row.status, { status: to, last_error: null, scheduled_at: null });
  }
  if (row.status === "publishing" || row.status === "published") {
    throw new MarketingError("LOCKED", 409, "Ya se publicó o se está publicando: no se puede editar");
  }
  const content = parseIdea({ ...row, ...body });
  checkCaption({ ...content, credits: row.credits });
  // Lo que se programó fue el texto anterior: con uno nuevo hay que aprobarlo otra vez.
  return change(row.id, row.status, { ...content, scheduled_at: null });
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
  return attachVideo(row, path, credits);
}

async function attachVideo(row: Row, path: string, credits: string | null): Promise<Idea> {
  const files = getSupabaseAdmin().storage.from(BUCKET);
  let idea: Idea;
  try {
    idea = await change(row.id, row.status, { status: "ready", video_path: path, credits, last_error: null, scheduled_at: null });
  } catch (error) {
    await files.remove([path]);
    throw error;
  }
  if (row.video_path) await files.remove([row.video_path]);
  return idea;
}

function assertUploadable(row: Row) {
  if (!["idea", "selected", "ready"].includes(row.status)) {
    throw new MarketingError("LOCKED", 409, "A esta idea no se le puede cambiar el video");
  }
}

/** Permiso de un solo uso para subir un video ya hecho directo a Supabase: Vercel no acepta archivos tan grandes. */
export async function videoUploadUrl(id: unknown): Promise<{ path: string; url: string }> {
  const row = await load(id);
  assertUploadable(row);
  const path = `${row.id}/${crypto.randomUUID()}.mp4`;
  const { data, error } = await getSupabaseAdmin().storage.from(BUCKET).createSignedUploadUrl(path);
  if (error) throw error;
  return { path, url: data.signedUrl };
}

/** Asocia a la idea el video que se subió con `videoUploadUrl`. */
export async function attachUploaded(id: unknown, path: unknown): Promise<Idea> {
  const row = await load(id);
  if (typeof path !== "string" || !path.startsWith(`${row.id}/`) || !UUID.test(path.slice(row.id.length + 1, -4)) || !path.endsWith(".mp4")) {
    throw new MarketingError("INVALID_PATH", 400, "Ese video no es de esta idea");
  }
  if (path === row.video_path) return toIdea(row);
  const files = getSupabaseAdmin().storage.from(BUCKET);
  const { data: file, error } = await files.info(path);
  if (error || !file) throw new MarketingError("NOT_UPLOADED", 409, "El video no terminó de subirse. Probá de nuevo.");
  try {
    assertUploadable(row);
    checkCaption({ ...row, credits: null });
    if (file.contentType !== "video/mp4" || !file.size || file.size > MAX_VIDEO_MB * 1024 * 1024) {
      throw new MarketingError("INVALID_VIDEO", 400, `Tiene que ser un MP4 de hasta ${MAX_VIDEO_MB} MB`);
    }
  } catch (error) {
    await files.remove([path]);
    throw error;
  }
  return attachVideo(row, path, null);
}

/** Aprobación de una persona para más adelante; `at` en null la cancela. */
export async function schedule(actor: Actor, id: unknown, at: unknown): Promise<Idea> {
  const row = await load(id);
  if (at === null) return change(row.id, "ready", { scheduled_at: null, approved_by_name: null });
  assertInstagram();
  if (row.status !== "ready" || !row.video_path) throw new MarketingError("NOT_READY", 409, "El video todavía no está listo");
  checkCaption(row);
  return change(row.id, "ready", { scheduled_at: parseSchedule(at), approved_by_name: actor.name, last_error: null });
}

/** Cron: publica lo programado que ya venció y termina lo que Instagram estaba procesando. */
export async function runScheduledPosts(now = Date.now()): Promise<{ sent: number; advanced: number; failed: number }> {
  if (!instagramConfigured()) return { sent: 0, advanced: 0, failed: 0 };
  const [due, inProgress] = await Promise.all([
    table().select("*").eq("status", "ready").lte("scheduled_at", new Date(now).toISOString()).order("scheduled_at").limit(3),
    table().select("id").eq("status", "publishing").limit(5),
  ]);
  if (due.error) throw due.error;
  if (inProgress.error) throw inProgress.error;
  const jobs = [
    ...(due.data as Row[]).map((row) => sendToInstagram(row, row.approved_by_name)),
    ...(inProgress.data as { id: string }[]).map((row) => advancePublishing(row.id, now)),
  ];
  const results = await Promise.allSettled(jobs);
  const failures = results.filter((r) => r.status === "rejected");
  for (const failure of failures) console.error("[marketing/programados]", failure.reason);
  return { sent: due.data.length, advanced: inProgress.data.length, failed: failures.length };
}

function assertInstagram() {
  if (!instagramConfigured()) {
    throw new MarketingError("INSTAGRAM_NOT_CONFIGURED", 503, "Falta conectar Instagram: INSTAGRAM_USER_ID e INSTAGRAM_ACCESS_TOKEN en el servidor.");
  }
}

/** Aprobación de una persona para publicar ahora. */
export async function approveAndPublish(actor: Actor, id: unknown): Promise<Idea> {
  assertInstagram();
  return sendToInstagram(await load(id), actor.name);
}

/** Manda el video a Instagram, que lo procesa antes de publicarlo. */
async function sendToInstagram(row: Row, approvedBy: string | null): Promise<Idea> {
  if (row.status !== "ready" || !row.video_path) throw new MarketingError("NOT_READY", 409, "El video todavía no está listo");
  const caption = checkCaption(row);
  // El cambio de estado va primero: un doble clic no crea dos publicaciones.
  // Y si lo reprogramaron o editaron después de leerlo, tampoco sale.
  const { data: claimed, error } = await table()
    .update({
      status: "publishing",
      ig_container_id: null,
      publish_claimed_at: null,
      last_error: null,
      approved_by_name: approvedBy,
      scheduled_at: null,
    })
    .eq("id", row.id)
    .eq("status", "ready")
    .eq("updated_at", row.updated_at)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!claimed) throw new MarketingError("CHANGED", 409, "La idea cambió mientras tanto. Actualizá y probá de nuevo.");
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
