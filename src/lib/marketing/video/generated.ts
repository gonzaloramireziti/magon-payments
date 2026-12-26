import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { falKey } from "@/lib/env";
import { AI_CLIP, clipSeconds, MarketingError, type Scene } from "@/lib/marketing/rules";

const MODEL = "claude-opus-5-6";
const QUEUE = "https://queue.fal.run";
const POLL_MS = 5_000;
/** Deja margen para armar el video dentro del límite de la función. */
const DEADLINE_MS = 9 * 60_000;

const PromptsSchema = z.object({ prompts: z.array(z.string()) });

const SYSTEM = `Escribís los pedidos para un generador de video con IA que hace las tomas realistas de un video corto narrado, vertical, de una empresa de software argentina.

Devolvé un pedido por escena, en el mismo orden, en inglés, de 40 a 70 palabras: qué se ve, qué se mueve, encuadre, movimiento de cámara y luz.

- La imagen tiene que contar lo que se dice en esa escena, también sin sonido.
- Una sola acción simple y posible por toma. Aspecto de película: fotografía natural, poca profundidad de campo.
- Misma época, paleta y tipo de luz en todo el video. Si la historia es de otra época, ropa, objetos y lugares de esa época.
- Lo importante va en la mitad de arriba: abajo van los subtítulos.
- Sin textos, letras, números, logos, marcas ni pantallas legibles.
- Sin personas reales reconocibles: si la historia nombra a alguien, mostrá manos, espaldas o siluetas, sin decir su nombre.`;

/** Pedidos de imagen de cada escena; sin Claude se usa «Qué se ve». */
export async function writePrompts(scenes: Scene[], apiKey: string | null): Promise<string[]> {
  const plain = scenes.map((s) => simplePrompt(s));
  if (!apiKey) return plain;
  try {
    const response = await new Anthropic({ apiKey, timeout: 60_000, maxRetries: 1 }).beta.messages.parse({
      model: MODEL,
      max_tokens: 8000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM,
      output_config: { effort: "low", format: betaZodOutputFormat(PromptsSchema) },
      messages: [{ role: "user", content: scenes.map((s, i) => `${i + 1}. ${s.text}\n   Qué se ve: ${s.footage || "(libre)"}`).join("\n") }],
    });
    const prompts = response.parsed_output?.prompts ?? [];
    return plain.map((fallback, i) => prompts[i]?.trim().slice(0, 2400) || fallback);
  } catch (error) {
    console.error("[marketing/video] no se pudieron escribir los pedidos con Claude", error);
    return plain;
  }
}

function simplePrompt(scene: Scene): string {
  return `Realistic cinematic vertical shot of ${scene.footage || "a small shop at work"}, natural light, shallow depth of field, slow camera movement, no text, no logos.`;
}

type Job = { status_url: string; response_url: string; cancel_url: string };

async function fal(url: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
  // Las direcciones de seguimiento vienen en la respuesta: la clave solo viaja a fal.
  if (new URL(url).origin !== QUEUE) throw new MarketingError("MEDIA_ERROR", 502, "fal.ai devolvió una dirección inesperada");
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: { Authorization: `Key ${falKey}`, "content-type": "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new MarketingError("MEDIA_ERROR", 502, "No se pudo conectar con fal.ai");
  }
  if (response.status === 401 || response.status === 403) {
    throw new MarketingError("FAL_REJECTED", 502, "fal.ai rechazó el pedido: revisá FAL_KEY y que la cuenta tenga saldo.");
  }
  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 300);
    throw new MarketingError("MEDIA_ERROR", 502, `fal.ai respondió ${response.status}: ${detail}`);
  }
  return (await response.json()) as Record<string, unknown>;
}

async function generateClip(prompt: string, seconds: number, deadline: number, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  const job = (await fal(`${QUEUE}/${AI_CLIP.endpoint}`, {
    method: "POST",
    body: JSON.stringify({ prompt, duration: String(seconds), aspect_ratio: "9:16", generate_audio: false }),
  })) as Job;
  try {
    let misses = 0;
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      signal.throwIfAborted();
      if (Date.now() > deadline) throw new MarketingError("MEDIA_TIMEOUT", 504, "La generación de las tomas está tardando demasiado. Probá en un rato.");
      let status: Record<string, unknown>;
      try {
        status = await fal(job.status_url);
        misses = 0;
      } catch (error) {
        // La toma ya se está pagando: un corte suelto no la descarta.
        if (++misses >= 5) throw error;
        continue;
      }
      if (status.status !== "COMPLETED") continue;
      if (status.error) throw new MarketingError("CLIP_FAILED", 502, "fal.ai no pudo generar una de las tomas");
      const result = (await fal(job.response_url)) as { video?: { url?: string } };
      if (!result.video?.url) throw new MarketingError("CLIP_FAILED", 502, "fal.ai no devolvió el video de una toma");
      return result.video.url;
    }
  } catch (error) {
    await fal(job.cancel_url, { method: "PUT" }).catch(() => {});
    throw error;
  }
}

/** Una toma por escena, todas a la vez. Si una definitivamente falla, se cancelan las demás para no pagarlas. */
export async function generateClips(scenes: Scene[], seconds: number[], prompts: string[], now = Date.now()): Promise<string[]> {
  const deadline = now + DEADLINE_MS;
  const stop = new AbortController();
  const settled = await Promise.allSettled(
    scenes.map(async (scene, i) => {
      const duration = clipSeconds(seconds[i]);
      try {
        try {
          return await generateClip(prompts[i], duration, deadline, stop.signal);
        } catch (error) {
          // Suele ser el filtro de contenido: se prueba una vez con un pedido más simple.
          const rejected = error instanceof MarketingError && (error.code === "CLIP_FAILED" || error.code === "MEDIA_ERROR");
          if (!rejected) throw error;
          return await generateClip(simplePrompt(scene), duration, deadline, stop.signal);
        }
      } catch (error) {
        stop.abort(error);
        throw error;
      }
    })
  );
  return settled.map((result) => {
    if (result.status === "rejected") throw stop.signal.reason ?? result.reason;
    return result.value;
  });
}
