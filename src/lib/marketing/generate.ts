import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { rateLimitMessage } from "@/lib/integrations/anthropicErrors";
import { MarketingError, parseIdea, type IdeaContent } from "@/lib/marketing/rules";

export const IDEAS_MODEL = "claude-opus-5-6";

const IdeasSchema = z.object({
  ideas: z.array(
    z.object({
      title: z.string(),
      scenes: z.array(
        z.object({
          text: z.string(),
          highlight: z.string(),
          cardTitle: z.string(),
          cardSubtitle: z.string(),
          footage: z.string(),
        })
      ),
      caption: z.string(),
      hashtags: z.array(z.string()),
      facts: z.array(z.string()),
    })
  ),
});

const SYSTEM = `Escribís guiones de videos cortos verticales para el Instagram de Magon Software, una empresa argentina que desarrolla software a medida para negocios. Los miran dueños de comercios y pymes que no saben de tecnología.

Formato de cada video: una historia o curiosidad real contada por una voz en off sobre tomas de archivo, de unos 30 segundos. Tiene que interesar por sí misma; no es un aviso.
- Entre 6 y 9 escenas y entre 70 y 90 palabras en total. Cada escena es una oración corta que se entiende al escucharla.
- La primera escena engancha con algo concreto y sorprendente, sin preguntas genéricas ni "¿sabías que...?".
- El cierre conecta la historia con algo que le pasa a quien tiene un negocio. No nombra precios ni promete resultados.
- Español rioplatense, con voseo.

Campos:
- highlight: la palabra o frase corta más importante de la escena, copiada tal cual de text.
- cardTitle y cardSubtitle: un cartel para mostrar un lugar, un año o una cifra; usalo en dos o tres escenas y dejá los dos vacíos en el resto.
- footage: en inglés, qué se ve en pantalla, en 1 a 3 palabras: un objeto, un lugar o una acción concreta que abunde en bancos de videos actuales. Sin épocas ("vintage", "1879"), nombres propios ni ideas abstractas. Distinto en cada escena.
- caption: el texto de la publicación. La historia resumida en frases cortas, separadas por líneas en blanco, y una pregunta final para comentar. Sin hashtags adentro.
- hashtags: entre 3 y 5, sin el numeral.
- facts: cada dato verificable que afirma el guion (fechas, cifras, nombres, hechos), uno por elemento, para comprobarlo antes de producir el video.

Usá solo hechos de los que estés seguro. No inventes estadísticas, estudios, citas ni clientes de Magon. Si no recordás una cifra exacta, contá la historia sin ella.`;

/** Ideas nuevas con la API key de quien las pide. */
export async function generateIdeas(
  apiKey: string,
  input: { topic: string; count: number; existing: string[] }
): Promise<IdeaContent[]> {
  const client = new Anthropic({ apiKey, timeout: 55_000, maxRetries: 0 });
  const request = [
    `Escribí ${input.count} ideas distintas entre sí.`,
    input.topic ? `Tema pedido: ${input.topic}` : "Tema libre.",
    input.existing.length ? `Ya hay videos o ideas sobre esto, no los repitas:\n${input.existing.map((t) => `- ${t}`).join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  let response;
  try {
    response = await client.beta.messages.parse({
      model: IDEAS_MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM,
      output_config: { effort: "low", format: betaZodOutputFormat(IdeasSchema) },
      messages: [{ role: "user", content: request }],
    });
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) {
      throw new MarketingError("INVALID_KEY", 400, "Anthropic rechazó tu API key. Revisala en «Mis integraciones».");
    }
    if (error instanceof Anthropic.RateLimitError) {
      throw new MarketingError("RATE_LIMITED", 429, rateLimitMessage(error));
    }
    if (error instanceof Anthropic.APIConnectionTimeoutError) {
      throw new MarketingError("TIMEOUT", 504, "Claude tardó demasiado. Probá de nuevo o pedí menos ideas.");
    }
    if (error instanceof Anthropic.APIError) {
      throw new MarketingError("ANTHROPIC_ERROR", 502, `Anthropic respondió ${error.status ?? "con error"}: ${error.message}`);
    }
    // El SDK no pudo leer la respuesta con el esquema.
    if (error instanceof Anthropic.AnthropicError) {
      throw new MarketingError("BAD_OUTPUT", 502, "Claude no devolvió ideas válidas. Probá de nuevo.");
    }
    throw error;
  }
  if (response.stop_reason === "refusal") throw new MarketingError("REFUSED", 422, "Claude no quiso escribir sobre ese tema. Probá con otro.");
  if (response.stop_reason !== "end_turn" || !response.parsed_output?.ideas.length) {
    throw new MarketingError("BAD_OUTPUT", 502, "Claude no devolvió ideas válidas. Probá de nuevo.");
  }
  return response.parsed_output.ideas.slice(0, input.count).map((idea) => parseIdea(idea));
}
