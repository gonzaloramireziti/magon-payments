import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { unstable_cache } from "next/cache";
import type { Actor } from "@/lib/admin/access";
import { anthropicKeyFor } from "@/lib/integrations/service";
import { marketingSetup, searchFootage, speak } from "@/lib/marketing/media";
import { isVideoStyle, MarketingError, type Idea, type Scene } from "@/lib/marketing/rules";
import { checkCaption, noteError, producible, storeVideo } from "@/lib/marketing/service";
import { estimateTimes, expandStarts, type Timing } from "@/lib/marketing/video/captions";
import { generateClips, writePrompts } from "@/lib/marketing/video/generated";
import { pickClips } from "@/lib/marketing/video/pick";
import { GAP, renderVideo, type Material } from "@/lib/marketing/video/render";

// Pixabay pide guardar cada búsqueda 24 horas en vez de repetirla.
const search = unstable_cache((query: string) => searchFootage(query), ["marketing-footage-v2"], { revalidate: 24 * 60 * 60 });

async function apiKeyOf(actor: Actor): Promise<string | null> {
  if (!actor.userId) return null;
  try {
    return await anthropicKeyFor(actor.userId);
  } catch {
    return null; // sin Claude conectado, las tomas se eligen por etiquetas
  }
}

function noFootage(scene: Scene, number: number): MarketingError {
  return new MarketingError(
    "NO_FOOTAGE",
    422,
    scene.footage
      ? `No encontré una toma para la escena ${number} («${scene.footage}»). Editá la idea y cambiá «Qué se ve».`
      : `A la escena ${number} le falta «Qué se ve». Completalo editando la idea.`
  );
}

async function download(url: string, file: string): Promise<void> {
  const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new MarketingError("MEDIA_ERROR", 502, `No se pudo bajar una toma (${response.status})`);
  await writeFile(file, Buffer.from(await response.arrayBuffer()));
}

export type Voice = { audio: string | null; timing: Timing };

export async function record(dir: string, scenes: Scene[], index: number): Promise<Voice> {
  const { text } = scenes[index];
  if (!marketingSetup().voice) return { audio: null, timing: estimateTimes(text) };
  const speech = await speak({ text, previous: scenes[index - 1]?.text, next: scenes[index + 1]?.text });
  const audio = path.join(dir, `voz-${index}.mp3`);
  await writeFile(audio, Buffer.from(speech.audio, "base64"));
  return { audio, timing: { starts: expandStarts(speech.characters, speech.starts), end: speech.end } };
}

type Prepared = { prepare: (index: number) => Promise<Material>; credits: string | null };

/** Tomas de Pixabay: se bajan mientras se arma el video. */
async function fromStock(dir: string, scenes: Scene[], apiKey: string | null, remake: boolean): Promise<Prepared> {
  const picked = await pickClips(scenes, { search, apiKey, remake });
  const clips = picked.map((clip, index) => {
    if (!clip) throw noFootage(scenes[index], index + 1);
    return clip;
  });
  const authors = new Set(clips.map((clip) => clip.author).filter(Boolean));
  return {
    credits: authors.size ? `Tomas: ${[...authors].join(", ")} (Pixabay)` : null,
    prepare: async (index) => {
      const clip = path.join(dir, `toma-${index}.mp4`);
      const [, voice] = await Promise.all([download(clips[index].url, clip), record(dir, scenes, index)]);
      return { clip, ...voice };
    },
  };
}

const AI_CREDITS = "Imágenes creadas con inteligencia artificial.";

/** Tomas generadas con IA. La voz va primero porque define cuánto dura cada una. */
async function fromAi(dir: string, scenes: Scene[], apiKey: string | null): Promise<Prepared> {
  const promptsReady = writePrompts(scenes, apiKey);
  const voices: Voice[] = [];
  for (const index of scenes.keys()) voices.push(await record(dir, scenes, index));
  const urls = await generateClips(scenes, voices.map((voice) => voice.timing.end + GAP), await promptsReady);
  return {
    credits: AI_CREDITS,
    prepare: async (index) => {
      const clip = path.join(dir, `toma-${index}.mp4`);
      await download(urls[index], clip);
      return { clip, ...voices[index] };
    },
  };
}

/** Arma el video de una idea (tomas, voz, subtítulos y cierre) y lo deja listo para aprobar. */
export async function produceVideo(actor: Actor, id: unknown, rawStyle: unknown = "stock"): Promise<Idea> {
  if (!isVideoStyle(rawStyle)) throw new MarketingError("INVALID_STYLE", 400, "Estilo de video inválido");
  const { idea, remake } = await producible(id);
  const setup = marketingSetup();
  if (rawStyle === "stock" && !setup.footage) throw new MarketingError("PIXABAY_NOT_CONFIGURED", 503, "Falta PIXABAY_API_KEY en el servidor");
  if (rawStyle === "realistic" && !setup.realistic) throw new MarketingError("FAL_NOT_CONFIGURED", 503, "Falta FAL_KEY en el servidor");

  // Se mira antes de generar: después ya se pagaron las tomas.
  if (rawStyle === "realistic") checkCaption({ ...idea, credits: AI_CREDITS });

  const { scenes } = idea;
  const dir = await mkdtemp(path.join(tmpdir(), "magon-video-"));
  try {
    const apiKey = await apiKeyOf(actor);
    const { prepare, credits } = rawStyle === "realistic" ? await fromAi(dir, scenes, apiKey) : await fromStock(dir, scenes, apiKey, remake);
    const { file } = await renderVideo(dir, scenes, prepare);
    return await storeVideo(idea.id, await readFile(file), credits);
  } catch (error) {
    // Queda en la idea: si la persona cerró la pestaña, lo ve al volver.
    const known = error instanceof MarketingError;
    if (!known) console.error("[marketing/video]", error);
    const message = known ? error.message : "No se pudo armar el video. Probá de nuevo.";
    await noteError(idea.id, message).catch(() => {});
    throw known ? error : new MarketingError("RENDER_FAILED", 500, message);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
