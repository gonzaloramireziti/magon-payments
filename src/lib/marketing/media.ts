import { elevenlabs, falKey, pixabayApiKey } from "@/lib/env";
import { instagramConfigured } from "@/lib/marketing/instagram";
import { MarketingError } from "@/lib/marketing/rules";

/** Tomas de archivo (Pixabay) y voz (ElevenLabs) de los videos. */
export type MarketingSetup = { footage: boolean; realistic: boolean; animated: boolean; voice: string | null; instagram: boolean };

export function marketingSetup(): MarketingSetup {
  const voice = elevenlabs.apiKey && elevenlabs.voiceId ? elevenlabs.voiceId : null;
  return {
    footage: Boolean(pixabayApiKey),
    realistic: Boolean(falKey),
    // El dibujo se sincroniza con la voz: sin voz no hay animado.
    animated: Boolean(voice),
    voice,
    instagram: instagramConfigured(),
  };
}

type StockFile = { url: string; width: number; height: number };
export type StockVideo = { id: number; duration: number; author: string; tags: string; thumbnail: string; files: StockFile[] };

const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

async function request(service: string, url: string, init?: RequestInit): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(50_000) });
  } catch {
    // El error original puede traer la URL, que en Pixabay lleva la clave.
    throw new MarketingError("MEDIA_ERROR", 502, `No se pudo conectar con ${service}`);
  }
  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 300);
    throw new MarketingError("MEDIA_ERROR", 502, `${service} respondió ${response.status}: ${detail}`);
  }
  return response.json();
}

export async function searchFootage(rawQuery: unknown): Promise<StockVideo[]> {
  if (!pixabayApiKey) throw new MarketingError("PIXABAY_NOT_CONFIGURED", 503, "Falta PIXABAY_API_KEY en el servidor");
  const q = text(rawQuery, 100);
  if (!q) throw new MarketingError("MISSING_QUERY", 400, "Falta qué buscar");
  const params = new URLSearchParams({ key: pixabayApiKey, q, video_type: "film", safesearch: "true", per_page: "200" });
  const data = (await request("Pixabay", `https://pixabay.com/api/videos/?${params}`)) as {
    hits?: Array<{ id: number; duration: number; user?: string; tags?: string; videos: Record<string, StockFile & { thumbnail?: string }> }>;
  };
  return (data.hits ?? []).map((hit) => ({
    id: hit.id,
    duration: hit.duration,
    author: hit.user ?? "",
    tags: hit.tags ?? "",
    thumbnail: hit.videos.tiny?.thumbnail ?? Object.values(hit.videos).find((f) => f.thumbnail)?.thumbnail ?? "",
    files: Object.values(hit.videos)
      .filter((f) => f.url)
      .map(({ url, width, height }) => ({ url, width, height })),
  }));
}

/** Voz de una escena, con el momento en que empieza cada carácter. */
export async function speak(body: Record<string, unknown>) {
  if (!elevenlabs.apiKey || !elevenlabs.voiceId) {
    throw new MarketingError("VOICE_NOT_CONFIGURED", 503, "Faltan ELEVENLABS_API_KEY y ELEVENLABS_VOICE_ID en el servidor");
  }
  const line = text(body.text, 300);
  if (!line) throw new MarketingError("MISSING_TEXT", 400, "Falta el texto");
  const data = (await request(
    "ElevenLabs",
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(elevenlabs.voiceId)}/with-timestamps`,
    {
      method: "POST",
      headers: { "xi-api-key": elevenlabs.apiKey, "content-type": "application/json" },
      // El texto vecino mantiene la entonación entre escenas.
      body: JSON.stringify({
        text: line,
        model_id: "eleven_multilingual_v2",
        previous_text: text(body.previous, 300) || undefined,
        next_text: text(body.next, 300) || undefined,
      }),
    }
  )) as {
    audio_base64: string;
    alignment?: { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] } | null;
  };
  if (!data.alignment?.characters?.length) throw new MarketingError("MEDIA_ERROR", 502, "ElevenLabs no devolvió los tiempos de la voz");
  return {
    audio: data.audio_base64,
    voice: elevenlabs.voiceId,
    characters: data.alignment.characters,
    starts: data.alignment.character_start_times_seconds,
    end: data.alignment.character_end_times_seconds.at(-1)!,
  };
}
