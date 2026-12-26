import type { StockVideo } from "@/lib/marketing/media";

export type Clip = { id: number; url: string; author: string };

/** Entre cuántas opciones se rota al rehacer un video. */
const CHOICES = 5;

/**
 * Una toma sin usar que alcance para 1080x1920. Van primero las verticales; una horizontal se
 * recorta al centro y necesita al menos 1080 de alto para no verse borrosa. `variant` elige otra
 * de las primeras opciones, para que rehacer un video no repita las mismas.
 */
export function pickClip(videos: StockVideo[], used: Set<number>, variant = 0): Clip | null {
  const options: Array<Clip & { vertical: boolean }> = [];
  for (const video of videos) {
    if (used.has(video.id) || video.duration < 4) continue;
    // El archivo más chico de los que sirven: los 4K pesan mucho más y casi no se nota.
    const file = video.files.filter((f) => Math.min(f.width, f.height) >= 1080).sort((a, b) => a.height - b.height)[0];
    if (file) options.push({ id: video.id, url: file.url, author: video.author, vertical: file.height > file.width });
  }
  if (!options.length) return null;
  const vertical = options.filter((o) => o.vertical);
  const best = [...vertical, ...options.filter((o) => !o.vertical)].slice(0, CHOICES);
  return best[variant % best.length];
}

/** La búsqueda y versiones más cortas: en inglés los adjetivos van adelante, así que se sacan primero. */
export function shorterQueries(query: string): string[] {
  const words = query.split(/\s+/).filter(Boolean);
  return words.map((_, i) => words.slice(i).join(" "));
}
