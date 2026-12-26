import { instagram } from "@/lib/env";
import { MarketingError } from "@/lib/marketing/rules";

/**
 * Publicación de reels con la API oficial de Instagram: se crea un contenedor con la URL del video,
 * Instagram lo procesa (puede tardar minutos) y recién ahí se publica.
 */

export type ContainerStatus = "IN_PROGRESS" | "FINISHED" | "PUBLISHED" | "ERROR" | "EXPIRED";

export function instagramConfigured(): boolean {
  return Boolean(instagram.userId && instagram.accessToken);
}

async function call<T>(path: string, params: Record<string, string>, method: "GET" | "POST"): Promise<T> {
  const url = new URL(`${instagram.graphUrl.replace(/\/$/, "")}/${path}`);
  const body = method === "POST" ? new URLSearchParams(params) : undefined;
  if (method === "GET") url.search = new URLSearchParams(params).toString();
  const response = await fetch(url, {
    method,
    body,
    // El token va en el encabezado para que no quede en URLs ni en logs.
    headers: { authorization: `Bearer ${instagram.accessToken}` },
    cache: "no-store",
    signal: AbortSignal.timeout(25_000),
  });
  const data = (await response.json().catch(() => ({}))) as T & { error?: { message?: string; error_user_msg?: string; code?: number } };
  if (!response.ok || data.error) {
    if (data.error?.code === 190) {
      throw new MarketingError("INSTAGRAM_TOKEN", 502, "Instagram rechazó el token: venció o fue revocado. Renová INSTAGRAM_ACCESS_TOKEN.");
    }
    const detail = data.error?.error_user_msg ?? data.error?.message ?? `error ${response.status}`;
    throw new MarketingError("INSTAGRAM_ERROR", 502, `Instagram respondió: ${detail}`);
  }
  return data;
}

export async function createReel(videoUrl: string, caption: string): Promise<string> {
  const data = await call<{ id: string }>(
    `${instagram.userId}/media`,
    { media_type: "REELS", video_url: videoUrl, caption, share_to_feed: "true" },
    "POST"
  );
  return data.id;
}

export async function reelStatus(containerId: string): Promise<{ status: ContainerStatus; detail: string | null }> {
  const data = await call<{ status_code: ContainerStatus; status?: string }>(containerId, { fields: "status_code,status" }, "GET");
  return { status: data.status_code, detail: data.status ?? null };
}

export async function publishReel(containerId: string): Promise<string> {
  const data = await call<{ id: string }>(`${instagram.userId}/media_publish`, { creation_id: containerId }, "POST");
  return data.id;
}

export async function reelPermalink(mediaId: string): Promise<string | null> {
  const data = await call<{ permalink?: string }>(mediaId, { fields: "permalink" }, "GET");
  return data.permalink ?? null;
}
