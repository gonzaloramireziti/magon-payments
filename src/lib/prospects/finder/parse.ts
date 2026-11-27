/**
 * Funciones puras del buscador de prospectos (se prueban en parse.test.ts):
 * arman la búsqueda, sacan la cuenta de Instagram de cada resultado y le ponen un puntaje.
 */

import type { Category } from "./categories";
import { mentionsExcludedLocality, type Locality } from "./localities";
import type { ProjectType } from "./project-types";

/** Un resultado tal como lo devuelve el buscador web (Serper, Brave...). */
export type SearchHit = { title: string; url: string; snippet: string };

/** Una cuenta de Instagram candidata, ya puntuada. */
export type Candidate = {
  handle: string;
  profileUrl: string;
  displayName: string | null;
  snippet: string;
  score: number;
  signals: string[];
  hasSolution: boolean;
};

/**
 * Búsqueda en Google/Brave acotada a perfiles de Instagram del rubro y la localidad, con palabras
 * que indican venta por mensajes y sin los que ya tienen tienda armada.
 */
export function buildQuery(type: ProjectType, category: Category, locality: Locality): string {
  const intent = type.intentTerms.length ? ` (${type.intentTerms.join(" OR ")})` : "";
  return `site:instagram.com "${category.term}" "${locality.term}"${intent} -tiendanube -shopify -"9 de julio"`;
}

// Primer segmento de instagram.com/<algo>/ que no es una cuenta.
const RESERVED = new Set([
  "p", "reel", "reels", "tv", "explore", "stories", "accounts", "about", "developer", "legal", "directory",
  "popular", "web", "tags", "locations", "challenge", "direct", "emails", "privacy", "terms", "session",
]);

const HANDLE = /^[a-z0-9._]{1,30}$/;

/** Saca la cuenta (sin @, en minúsculas) de la URL o, si es un post, del título «Nombre (@cuenta)». */
export function extractHandle(hit: SearchHit): string | null {
  const fromTitle = hit.title.match(/\(@([A-Za-z0-9._]{1,30})\)/)?.[1] ?? hit.title.match(/@([A-Za-z0-9._]{1,30})\b/)?.[1];
  let fromUrl: string | null = null;
  try {
    const url = new URL(hit.url);
    if (/(^|\.)instagram\.com$/i.test(url.hostname)) {
      const first = url.pathname.split("/").filter(Boolean)[0]?.toLowerCase() ?? "";
      if (first && !RESERVED.has(first) && HANDLE.test(first)) fromUrl = first;
    }
  } catch {
    return null;
  }
  const handle = (fromUrl ?? fromTitle ?? "").toLowerCase().replace(/\.+$/, "");
  return HANDLE.test(handle) ? handle : null;
}

/** «Tienda Lola (@tiendalola) • Fotos y videos de Instagram» → «Tienda Lola». */
export function extractDisplayName(title: string): string | null {
  const name = title
    .replace(/\s*\(@[^)]*\).*$/, "")
    .replace(/\s*[•|·-]\s*(Instagram|Fotos y videos|Instagram photos).*$/i, "")
    .replace(/\s+on Instagram.*$/i, "")
    .replace(/\s+en Instagram.*$/i, "")
    .trim();
  if (!name || /^instagram$/i.test(name) || name.startsWith("@")) return null;
  return name.slice(0, 120);
}

export function scoreHit(type: ProjectType, hit: SearchHit, locality: Locality | null): { score: number; signals: string[]; hasSolution: boolean } {
  const text = `${hit.title}\n${hit.snippet}`;
  let score = 30;
  const signals: string[] = [];
  for (const s of type.positive) {
    if (s.pattern.test(text)) {
      score += s.weight;
      signals.push(s.label);
    }
  }
  if (locality && text.toLowerCase().includes(locality.term.toLowerCase())) {
    score += 10;
    signals.push(`Menciona ${locality.term}`);
  }
  const solved = type.hasSolution.filter((s) => s.pattern.test(text));
  for (const s of solved) signals.push(s.label);
  if (solved.length) score -= 45;
  return { score: Math.max(0, Math.min(100, score)), signals, hasSolution: solved.length > 0 };
}

/**
 * De los resultados crudos a candidatos: una entrada por cuenta (la de mejor puntaje), sin los que
 * mencionan una localidad excluida.
 */
export function toCandidates(type: ProjectType, hits: SearchHit[], locality: Locality | null): Candidate[] {
  const byHandle = new Map<string, Candidate>();
  for (const hit of hits) {
    const handle = extractHandle(hit);
    if (!handle) continue;
    if (mentionsExcludedLocality(`${hit.title}\n${hit.snippet}`)) continue;
    const { score, signals, hasSolution } = scoreHit(type, hit, locality);
    const candidate: Candidate = {
      handle,
      profileUrl: `https://www.instagram.com/${handle}/`,
      displayName: extractDisplayName(hit.title),
      snippet: hit.snippet.slice(0, 500),
      score,
      signals,
      hasSolution,
    };
    const prev = byHandle.get(handle);
    if (!prev || candidate.score > prev.score) {
      byHandle.set(handle, { ...candidate, displayName: candidate.displayName ?? prev?.displayName ?? null });
    }
  }
  return [...byHandle.values()].sort((a, b) => b.score - a.score);
}

/**
 * Próximas combinaciones localidad × rubro a buscar: primero las menos buscadas, y entre ellas las
 * de prioridad 1 (conurbano y ciudades grandes). Así el buscador automático cubre la provincia
 * entera de a poco, sin repetir.
 */
export function nextCombos(
  localities: ReadonlyArray<Locality>,
  categories: ReadonlyArray<Category>,
  done: ReadonlyArray<{ localityId: string; categoryId: string }>,
  limit: number,
  fixed: { localityId?: string | null; categoryId?: string | null } = {}
): Array<{ locality: Locality; category: Category }> {
  const counts = new Map<string, number>();
  for (const d of done) counts.set(`${d.localityId}|${d.categoryId}`, (counts.get(`${d.localityId}|${d.categoryId}`) ?? 0) + 1);
  const combos: Array<{ locality: Locality; category: Category; times: number; order: number }> = [];
  let order = 0;
  for (const locality of localities) {
    if (fixed.localityId && locality.id !== fixed.localityId) continue;
    for (const category of categories) {
      if (fixed.categoryId && category.id !== fixed.categoryId) continue;
      combos.push({ locality, category, times: counts.get(`${locality.id}|${category.id}`) ?? 0, order: order++ });
    }
  }
  // Con el mismo «times» y prioridad, recorre un rubro en todas las localidades antes de pasar al
  // siguiente: cada tanda trae comercios de lugares distintos en vez de agotar una sola localidad.
  const catIndex = new Map(categories.map((c, i) => [c.id, i]));
  combos.sort(
    (a, b) =>
      a.times - b.times ||
      a.locality.priority - b.locality.priority ||
      (catIndex.get(a.category.id) ?? 0) - (catIndex.get(b.category.id) ?? 0) ||
      a.order - b.order
  );
  return combos.slice(0, Math.max(0, limit)).map(({ locality, category }) => ({ locality, category }));
}
