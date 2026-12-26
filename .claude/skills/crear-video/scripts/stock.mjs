// Tomas de archivo de Pixabay (https://pixabay.com/api/docs/).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

const DAY = 24 * 60 * 60 * 1000;

/**
 * El primer resultado sin usar que alcance para 1080x1920. Van primero los verticales; uno
 * horizontal se recorta al centro y necesita al menos 1080 de alto para no verse borroso.
 */
export function pickClip(hits, used) {
  const options = [];
  for (const hit of hits) {
    if (used.has(hit.id) || hit.duration < 4) continue;
    const files = Object.values(hit.videos).filter((f) => f.url && Math.min(f.width, f.height) >= 1080);
    // El más chico de los que sirven: los 4K pesan mucho más y casi no se nota.
    const file = files.sort((a, b) => a.height - b.height)[0];
    if (file) options.push({ id: hit.id, link: file.url, author: hit.user ?? "", page: hit.pageURL, vertical: file.height > file.width });
  }
  return options.find((o) => o.vertical) ?? options[0] ?? null;
}

/** Busca una toma. Pixabay pide guardar 24 horas cada respuesta en vez de repetir la consulta. */
export async function searchClip(query, used, { key, cacheDir }) {
  const params = { q: query.slice(0, 100), video_type: "film", safesearch: "true", per_page: "200" };
  const file = path.join(cacheDir, `${createHash("sha1").update(JSON.stringify(params)).digest("hex")}.json`);
  let hits;
  if (existsSync(file) && Date.now() - statSync(file).mtimeMs < DAY) {
    hits = JSON.parse(readFileSync(file, "utf8"));
  } else {
    const response = await fetch(`https://pixabay.com/api/videos/?${new URLSearchParams({ key, ...params })}`);
    if (!response.ok) throw new Error(`Pixabay respondió ${response.status}: ${(await response.text()).slice(0, 200)}`);
    ({ hits } = await response.json());
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(file, JSON.stringify(hits));
  }
  return pickClip(hits, used);
}
