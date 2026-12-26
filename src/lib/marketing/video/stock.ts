import type { StockVideo } from "@/lib/marketing/media";

export type Clip = { id: number; url: string; author: string; thumbnail: string; vertical: boolean };

const wordsOf = (value: string) => value.toLowerCase().match(/[a-z]{3,}/g) ?? [];
const same = (a: string, b: string) => a === b || a === `${b}s` || b === `${a}s` || a === `${b}es` || b === `${a}es`;

/** Cuánto coinciden las etiquetas con la búsqueda. La última palabra (el objeto) vale más que los adjetivos. */
export function relevance(tags: string, query: string): number {
  const have = wordsOf(tags);
  const wanted = wordsOf(query);
  return wanted.reduce((n, w, i) => n + (have.some((t) => same(t, w)) ? (i === wanted.length - 1 ? 2 : 1) : 0), 0);
}

/**
 * Tomas que alcanzan para 1080x1920, de la más relacionada a la menos. Pixabay completa los
 * resultados con videos que no tienen nada que ver, así que no se confía en su orden. A igual
 * relación van primero las verticales; una horizontal se recorta al centro.
 */
export function rankClips(videos: StockVideo[], query: string): Clip[] {
  const options: Array<Clip & { score: number }> = [];
  for (const video of videos) {
    if (video.duration < 4) continue;
    // El archivo más chico de los que sirven: los 4K pesan mucho más y casi no se nota.
    const file = video.files.filter((f) => Math.min(f.width, f.height) >= 1080).sort((a, b) => a.height - b.height)[0];
    if (!file) continue;
    options.push({
      id: video.id,
      url: file.url,
      author: video.author,
      thumbnail: video.thumbnail,
      vertical: file.height > file.width,
      score: relevance(video.tags, query),
    });
  }
  return options
    .sort((a, b) => b.score - a.score || Number(b.vertical) - Number(a.vertical))
    .map(({ score: _score, ...clip }) => clip);
}

/** La búsqueda y versiones más cortas: en inglés los adjetivos van adelante, así que se sacan primero. */
export function shorterQueries(query: string): string[] {
  const words = query.split(/\s+/).filter(Boolean);
  return words.map((_, i) => words.slice(i).join(" "));
}
