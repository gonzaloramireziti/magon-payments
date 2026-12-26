import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import type { StockVideo } from "@/lib/marketing/media";
import type { Scene } from "@/lib/marketing/rules";
import { optionSheet } from "@/lib/marketing/video/draw";
import { rankClips, shorterQueries, type Clip } from "@/lib/marketing/video/stock";

const MODEL = "claude-opus-5-6";
/** Opciones que se miran por escena. */
const OPTIONS = 6;
/** Las vueltas siguientes son para las escenas en las que ninguna opción servía. */
const ROUNDS = 3;
/** Búsquedas nuevas que puede proponer por escena. */
const QUERIES = 3;

type Search = (query: string) => Promise<StockVideo[]>;

const ChoiceSchema = z.object({
  scenes: z.array(z.object({ scene: z.number(), option: z.number(), queries: z.array(z.string()) })),
});

const SYSTEM = `Elegís las tomas de archivo de un video corto narrado. Para cada escena ves una tira con opciones numeradas de izquierda a derecha, recortadas como se van a ver.

Elegí la opción que mejor acompaña lo que se dice en esa escena. Alguien que mira sin sonido tiene que entender por qué está esa imagen: sirve si muestra el objeto, el lugar o la acción de la frase, o algo claramente cercano. No sirve si solo comparte el ambiente o el color. Descartá las que tengan marcas, textos o marcas de agua. No repitas la misma toma en dos escenas.

- scene: el número de escena.
- option: el número de la opción elegida, o 0 si ninguna sirve.
- queries: si option es 0, tres búsquedas en inglés de 1 a 2 palabras, distintas entre sí y de la original, con cosas muy comunes en bancos de videos actuales (sin épocas, nombres propios ni marcas). Pensá qué objeto o acción cotidiana cuenta lo mismo. Si elegiste una, dejalo vacío.`;

const LAST_ROUND = "Esta es la última vuelta: elegí siempre la opción que menos desentone, nunca 0.";

/** Primeras opciones de la escena, con la búsqueda que trae la idea. */
async function firstOptions(scene: Scene, search: Search, remake: boolean): Promise<Clip[]> {
  const found = new Map<number, Clip>();
  const wanted = remake ? OPTIONS * 2 : OPTIONS;
  for (const q of shorterQueries(scene.footage)) {
    for (const clip of rankClips(await search(q), q).slice(0, wanted)) if (!found.has(clip.id)) found.set(clip.id, clip);
    if (found.size >= wanted) break;
  }
  const all = [...found.values()];
  // Al rehacer se saltean algunas al azar, para que no salga el mismo video.
  while (remake && all.length > OPTIONS) all.splice(Math.floor(Math.random() * all.length), 1);
  return all.slice(0, OPTIONS);
}

/** Opciones de las búsquedas que propuso Claude, mezcladas y sin las que ya rechazó. */
async function moreOptions(queries: string[], search: Search, rejected: Clip[]): Promise<Clip[]> {
  const lists = await Promise.all(queries.map(async (q) => rankClips(await search(q), q)));
  const seen = new Set(rejected.map((clip) => clip.id));
  const mixed: Clip[] = [];
  for (let i = 0; i < OPTIONS; i++) {
    for (const list of lists) {
      const clip = list[i];
      if (!clip || seen.has(clip.id)) continue;
      seen.add(clip.id);
      mixed.push(clip);
    }
  }
  return mixed.slice(0, OPTIONS);
}

async function ask(apiKey: string, scenes: Scene[], pending: number[], sheets: Map<number, Buffer>, last: boolean) {
  const content: Anthropic.Beta.BetaContentBlockParam[] = [
    { type: "text", text: `Guion completo:\n${scenes.map((s, i) => `${i + 1}. ${s.text}`).join("\n")}` },
  ];
  for (const index of pending) {
    const sheet = sheets.get(index);
    if (!sheet) continue;
    content.push({ type: "text", text: `Escena ${index + 1}: «${scenes[index].text}»` });
    content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: sheet.toString("base64") } });
  }
  if (last) content.push({ type: "text", text: LAST_ROUND });
  const response = await new Anthropic({ apiKey, timeout: 45_000, maxRetries: 1 }).beta.messages.parse({
    model: MODEL,
    max_tokens: 8000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: SYSTEM,
    output_config: { effort: "low", format: betaZodOutputFormat(ChoiceSchema) },
    messages: [{ role: "user", content }],
  });
  return response.parsed_output?.scenes ?? [];
}

/**
 * Una toma por escena (`null` si no hubo ninguna). Con API key, Claude mira las opciones y elige;
 * sin ella, o si falla, queda la más relacionada según las etiquetas.
 */
export async function pickClips(
  scenes: Scene[],
  { search, apiKey, remake }: { search: Search; apiKey: string | null; remake: boolean }
): Promise<Array<Clip | null>> {
  const picked: Array<Clip | null> = scenes.map(() => null);
  const fallback: Clip[][] = scenes.map(() => []);
  const queries: string[][] = scenes.map(() => []);
  let pending = scenes.map((_, i) => i);

  for (let round = 0; round < ROUNDS && pending.length; round++) {
    const pools = new Map<number, Clip[]>();
    const sheets = new Map<number, Buffer>();
    await Promise.all(
      pending.map(async (index) => {
        const pool = queries[index].length
          ? await moreOptions(queries[index], search, fallback[index])
          : round === 0
            ? await firstOptions(scenes[index], search, remake)
            : [];
        // Las nuevas van adelante: las anteriores ya fueron rechazadas.
        fallback[index].unshift(...pool);
        if (!apiKey || !pool.length) return;
        const { image, shown } = await optionSheet(pool);
        if (!shown.length) return;
        pools.set(index, shown);
        sheets.set(index, image);
      })
    );
    if (!apiKey) break;
    if (!sheets.size && round > 0) break;
    try {
      for (const choice of await ask(apiKey, scenes, pending, sheets, round === ROUNDS - 1)) {
        const index = choice.scene - 1;
        if (!pending.includes(index)) continue;
        const clip = pools.get(index)?.[choice.option - 1];
        if (clip && !picked.some((p) => p?.id === clip.id)) picked[index] = clip;
        else queries[index] = choice.queries.map((q) => q.trim()).filter(Boolean).slice(0, QUERIES);
      }
    } catch (error) {
      console.error("[marketing/video] no se pudieron elegir las tomas con Claude", error);
      break;
    }
    pending = pending.filter((index) => !picked[index]);
  }

  for (const index of scenes.keys()) {
    picked[index] ??= fallback[index].find((clip) => !picked.some((p) => p?.id === clip.id)) ?? null;
  }
  return picked;
}
