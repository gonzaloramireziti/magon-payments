import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { unstable_cache } from "next/cache";
import type { Actor } from "@/lib/admin/access";
import { anthropicKeyFor } from "@/lib/integrations/service";
import { marketingSetup, searchFootage, speak } from "@/lib/marketing/media";
import { MarketingError, type Idea, type Scene } from "@/lib/marketing/rules";
import { noteError, producible, storeVideo } from "@/lib/marketing/service";
import { estimateTimes, expandStarts } from "@/lib/marketing/video/captions";
import { pickClips } from "@/lib/marketing/video/pick";
import { renderVideo, type Material } from "@/lib/marketing/video/render";
import type { Clip } from "@/lib/marketing/video/stock";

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
  if (!response.ok) throw new MarketingError("MEDIA_ERROR", 502, `No se pudo bajar una toma de Pixabay (${response.status})`);
  await writeFile(file, Buffer.from(await response.arrayBuffer()));
}

/** Arma el video de una idea (tomas, voz, subtítulos y cierre) y lo deja listo para aprobar. */
export async function produceVideo(actor: Actor, id: unknown): Promise<Idea> {
  const { idea, remake } = await producible(id);
  const { footage, voice } = marketingSetup();
  if (!footage) throw new MarketingError("PIXABAY_NOT_CONFIGURED", 503, "Falta PIXABAY_API_KEY en el servidor");

  const { scenes } = idea;
  const dir = await mkdtemp(path.join(tmpdir(), "magon-video-"));

  async function prepare(index: number, found: Clip): Promise<Material> {
    const scene = scenes[index];
    const clip = path.join(dir, `toma-${index}.mp4`);
    const [, speech] = await Promise.all([
      download(found.url, clip),
      voice ? speak({ text: scene.text, previous: scenes[index - 1]?.text, next: scenes[index + 1]?.text }) : null,
    ]);
    if (!speech) return { clip, audio: null, timing: estimateTimes(scene.text) };
    const audio = path.join(dir, `voz-${index}.mp3`);
    await writeFile(audio, Buffer.from(speech.audio, "base64"));
    return { clip, audio, timing: { starts: expandStarts(speech.characters, speech.starts), end: speech.end } };
  }

  try {
    const picked = await pickClips(scenes, { search, apiKey: await apiKeyOf(actor), remake });
    const clips = picked.map((clip, index) => {
      if (!clip) throw noFootage(scenes[index], index + 1);
      return clip;
    });
    const authors = new Set(clips.map((clip) => clip.author).filter(Boolean));
    const { file } = await renderVideo(dir, scenes, (index) => prepare(index, clips[index]));
    return await storeVideo(idea.id, await readFile(file), authors.size ? `Tomas: ${[...authors].join(", ")} (Pixabay)` : null);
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
