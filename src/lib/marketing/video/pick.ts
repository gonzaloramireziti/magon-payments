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
/** La segunda vuelta es para las escenas en las que ninguna opción servía. */
const ROUNDS = 2;

type Search = (query: string) => Promise<StockVideo[]>;

const ChoiceSchema = z.object({
  scenes: z.array(z.object({ scene: z.number(), option: z.number(), query: z.string() })),
});

const SYSTEM = `Elegís las tomas de archivo de un video corto narrado. Para cada escena ves una tira con opciones numeradas de izquierda a derecha, recortadas como se van a ver.

Elegí la opción que mejor acompaña lo que se dice en esa escena. Alguien que mira sin sonido tiene que entender por qué está esa imagen: sirve si muestra el objeto, el lugar o la acción de la frase, o algo claramente cercano. No sirve si solo comparte el ambiente o el color. Descartá las que tengan marcas, textos o marcas de agua. No repitas la misma toma en dos escenas.

- scene: el número de escena.
- option: el número de la opción elegida, o 0 si ninguna sirve.
- query: si option es 0, otra búsqueda en inglés de 1 a 3 palabras, con algo común en bancos de videos actuales (sin épocas, nombres propios ni marcas). Si elegiste una, dejalo vacío.`;

async function options(scene: Scene, query: string, search: Search, remake: boolean): Promise<Clip[]> {
  const found = new Map<number, Clip>();
  const wanted = remake ? OPTIONS * 2 : OPTIONS;
  for (const q of shorterQueries(query || scene.footage)) {
    for (const clip of rankClips(await search(q), q).slice(0, wanted)) if (!found.has(clip.id)) found.set(clip.id, clip);
    if (found.size >= wanted) break;
  }
  const all = [...found.values()];
  // Al rehacer se saltean algunas al azar, para que no salga el mismo video.
  while (remake && all.length > OPTIONS) all.splice(Math.floor(Math.random() * all.length), 1);
  return all.slice(0, OPTIONS);
}

async function ask(apiKey: string, scenes: Scene[], pending: number[], sheets: Map<number, Buffer>) {
  const content: Anthropic.Beta.BetaContentBlockParam[] = [
    { type: "text", text: `Guion completo:\n${scenes.map((s, i) => `${i + 1}. ${s.text}`).join("\n")}` },
  ];
  for (const index of pending) {
    const sheet = sheets.get(index);
    if (!sheet) continue;
    content.push({ type: "text", text: `Escena ${index + 1}: «${scenes[index].text}»` });
    content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: sheet.toString("base64") } });
  }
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
  const queries = scenes.map((s) => s.footage);
  let pending = scenes.map((_, i) => i);

  for (let round = 0; round < ROUNDS && pending.length; round++) {
    const pools = new Map<number, Clip[]>();
    const sheets = new Map<number, Buffer>();
    await Promise.all(
      pending.map(async (index) => {
        const pool = await options(scenes[index], queries[index], search, remake);
        fallback[index].push(...pool);
        if (!apiKey || !pool.length) return;
        const { image, shown } = await optionSheet(pool);
        if (!shown.length) return;
        pools.set(index, shown);
        sheets.set(index, image);
      })
    );
    if (!apiKey) break;
    try {
      for (const choice of await ask(apiKey, scenes, pending, sheets)) {
        const index = choice.scene - 1;
        if (!pending.includes(index)) continue;
        const clip = pools.get(index)?.[choice.option - 1];
        if (clip && !picked.some((p) => p?.id === clip.id)) picked[index] = clip;
        else if (choice.query.trim()) queries[index] = choice.query.trim();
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
