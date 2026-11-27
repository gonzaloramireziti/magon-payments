/**
 * Proveedor de búsqueda web del buscador de prospectos. Se elige por variable de entorno:
 *
 * - SERPER_API_KEY → https://serper.dev (resultados de Google; tiene cupo gratis para arrancar).
 * - BRAVE_SEARCH_API_KEY → https://brave.com/search/api (índice propio de Brave).
 *
 * Si están las dos, se usa Serper. Sin ninguna, el buscador avisa en el panel que falta configurarlo.
 * No se scrapea Instagram: solo se leen los resultados públicos del buscador.
 */

import { prospectFinder } from "@/lib/env";
import type { SearchHit } from "./parse";

export type SearchProvider = { name: string; search(query: string, page: number): Promise<SearchHit[]> };

export class SearchProviderError extends Error {
  code = "SEARCH_PROVIDER_ERROR";
  statusCode = 502;
}

async function fetchJson(url: string, init: RequestInit): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), prospectFinder.timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal, cache: "no-store" });
    if (response.status === 401 || response.status === 403) throw new SearchProviderError("La API key del buscador no es válida");
    if (response.status === 429) throw new SearchProviderError("Se agotó el cupo del buscador por ahora. Probá más tarde.");
    if (!response.ok) {
      // El proveedor explica el motivo en el cuerpo (créditos agotados, parámetro inválido...): se muestra en el panel.
      const detail = (await response.text().catch(() => "")).replace(/\s+/g, " ").trim().slice(0, 300);
      console.error("[prospect-finder] búsqueda rechazada", response.status, detail);
      throw new SearchProviderError(`El buscador respondió ${response.status}${detail ? `: ${detail}` : ""}`);
    }
    return await response.json();
  } catch (error) {
    if (error instanceof SearchProviderError) throw error;
    if ((error as Error).name === "AbortError") throw new SearchProviderError("El buscador tardó demasiado en responder");
    throw new SearchProviderError("No se pudo conectar con el buscador");
  } finally {
    clearTimeout(timer);
  }
}

const serper = (apiKey: string): SearchProvider => ({
  name: "Serper (Google)",
  async search(query, page) {
    const data = (await fetchJson("https://google.serper.dev/search", {
      method: "POST",
      headers: { "x-api-key": apiKey, "content-type": "application/json" },
      // Sin `num`: Google lo dio de baja en 2025 y pedir más de 10 resultados puede hacer fallar la búsqueda.
      body: JSON.stringify({ q: query, gl: "ar", hl: "es", page }),
    })) as { organic?: Array<{ title?: string; link?: string; snippet?: string }> };
    return (data.organic ?? []).map((r) => ({ title: r.title ?? "", url: r.link ?? "", snippet: r.snippet ?? "" }));
  },
});

const brave = (apiKey: string): SearchProvider => ({
  name: "Brave Search",
  async search(query, page) {
    const params = new URLSearchParams({ q: query, country: "AR", search_lang: "es", count: "20", offset: String(Math.max(0, page - 1)) });
    const data = (await fetchJson(`https://api.search.brave.com/res/v1/web/search?${params}`, {
      headers: { accept: "application/json", "x-subscription-token": apiKey },
    })) as { web?: { results?: Array<{ title?: string; url?: string; description?: string }> } };
    return (data.web?.results ?? []).map((r) => ({
      title: r.title ?? "",
      url: r.url ?? "",
      // Brave marca las coincidencias con <strong>.
      snippet: (r.description ?? "").replace(/<[^>]+>/g, ""),
    }));
  },
});

export function getSearchProvider(): SearchProvider | null {
  if (prospectFinder.serperApiKey) return serper(prospectFinder.serperApiKey);
  if (prospectFinder.braveApiKey) return brave(prospectFinder.braveApiKey);
  return null;
}
