// Reglas de las ideas de marketing. Sin dependencias: las usan el servidor, el panel y los tests.

export type IdeaStatus = "idea" | "selected" | "ready" | "publishing" | "published" | "discarded";

export type Scene = {
  /** Lo que se escucha y se lee. */
  text: string;
  /** Palabra o frase de `text` que se resalta en los subtítulos ("" = ninguna). */
  highlight: string;
  /** Cartel de dato o lugar ("" = sin cartel). */
  cardTitle: string;
  cardSubtitle: string;
  /** Qué buscar en el banco de videos, en inglés. */
  footage: string;
};

export type IdeaContent = { title: string; scenes: Scene[]; caption: string; hashtags: string[]; facts: string[] };

export type Idea = IdeaContent & {
  id: string;
  status: IdeaStatus;
  videoUrl: string | null;
  credits: string | null;
  permalink: string | null;
  publishedAt: string | null;
  approvedBy: string | null;
  lastError: string | null;
  createdAt: string;
  /** Video animado en curso. */
  animation: { look: string; startedAt: string } | null;
};

/** De dónde salen las imágenes: banco de tomas o generadas con IA. */
export type VideoStyle = "stock" | "realistic";
export const isVideoStyle = (value: unknown): value is VideoStyle => value === "stock" || value === "realistic";

/** Generador de los videos realistas. Precio por segundo sin sonido, según fal.ai (diciembre de 2026). */
export const AI_CLIP = { endpoint: "fal-ai/kling-video/v3/standard/text-to-video", usdPerSecond: 0.084, min: 3, max: 15 };

/** Segundos que se piden para cubrir una escena: enteros y dentro de lo que acepta el generador. */
export const clipSeconds = (seconds: number) => Math.min(AI_CLIP.max, Math.max(AI_CLIP.min, Math.ceil(seconds)));

/** Costo aproximado en dólares de generar las tomas; la voz dice unas 2,6 palabras por segundo. */
export function realisticCost(scenes: Scene[]): number {
  const seconds = scenes.reduce((n, s) => n + clipSeconds(s.text.split(/\s+/).filter(Boolean).length / 2.6 + 0.25), 0);
  return seconds * AI_CLIP.usdPerSecond;
}

/** Estilos de dibujo de los videos animados. El id es la carpeta del estilo en el motor. */
export const ANIMATED_LOOKS = [
  { value: "infografia-flat", label: "Infografía plana", hint: "Cifras, comparaciones y procesos cortos" },
  { value: "isometrico", label: "Mundo isométrico", hint: "Cómo funciona un negocio o un servicio" },
  { value: "papel", label: "Papel recortado", hint: "Curiosidades y cosas de todos los días" },
  { value: "collage-editorial", label: "Collage editorial", hint: "De dónde sale algo y por qué cambió" },
  { value: "hq", label: "Cómic", hint: "Anécdotas con un personaje y una sorpresa" },
  { value: "pop-art", label: "Pop art", hint: "Inventos por accidente y objetos con historia" },
  { value: "scrapbook", label: "Álbum de recortes", hint: "Una historia contada por sus momentos" },
  { value: "retro", label: "Videojuego retro", hint: "Un problema y quien lo resuelve" },
  { value: "pizarra-blanca", label: "Pizarra blanca", hint: "Consejos y explicaciones paso a paso" },
  { value: "caderno", label: "Cuaderno garabateado", hint: "Trucos, hábitos y humor" },
  { value: "plano-tecnico", label: "Plano técnico", hint: "Cómo es algo por dentro" },
  { value: "numeros", label: "Números que crecen", hint: "Una cifra que sorprende" },
  { value: "texto-cinetico", label: "Texto en movimiento", hint: "Frases que valen por sí mismas" },
  { value: "art-deco", label: "Art Déco", hint: "Récords, lujo y épocas doradas" },
];
export const lookLabel = (look: string) => ANIMATED_LOOKS.find((l) => l.value === look)?.label ?? look;

/** Tope de gasto en Claude por video animado, en dólares. */
export const ANIMATION_BUDGET_USD = 8;

export const MAX_SCENES = 12;
export const MAX_HASHTAGS = 30;
/** Límite de Instagram para el texto completo. */
export const MAX_CAPTION = 2200;

export class MarketingError extends Error {
  code: string;
  statusCode: number;
  constructor(code: string, statusCode: number, message: string) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function texts(value: unknown, max: number): string[] {
  return (Array.isArray(value) ? value : []).map((v) => text(v, max)).filter(Boolean);
}

function cleanScene(raw: unknown): Scene {
  const s = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const line = text(s.text, 300);
  const highlight = text(s.highlight, 60);
  return {
    text: line,
    // Si no está tal cual en la frase no se podría resaltar.
    highlight: line.toLowerCase().includes(highlight.toLowerCase()) ? highlight : "",
    cardTitle: text(s.cardTitle, 40),
    cardSubtitle: text(s.cardSubtitle, 50),
    footage: text(s.footage, 120),
  };
}

/** Valida y limpia el contenido de una idea (de Claude, del panel o de la skill). */
export function parseIdea(raw: Record<string, unknown>): IdeaContent {
  const title = text(raw.title, 120);
  if (!title) throw new MarketingError("MISSING_TITLE", 400, "Falta el título");
  const scenes = (Array.isArray(raw.scenes) ? raw.scenes : []).map(cleanScene).filter((s) => s.text);
  if (!scenes.length) throw new MarketingError("MISSING_SCENES", 400, "El guion necesita al menos una escena");
  if (scenes.length > MAX_SCENES) throw new MarketingError("TOO_MANY_SCENES", 400, `Son hasta ${MAX_SCENES} escenas`);
  const hashtags = [...new Set(texts(raw.hashtags, 60).map((h) => h.replace(/[^\p{L}\p{N}_]/gu, "")).filter(Boolean))];
  if (hashtags.length > MAX_HASHTAGS) throw new MarketingError("TOO_MANY_HASHTAGS", 400, `Son hasta ${MAX_HASHTAGS} hashtags`);
  const content = { title, scenes, caption: text(raw.caption, 5000), hashtags, facts: texts(raw.facts, 300) };
  if (fullCaption(content).length > MAX_CAPTION) {
    throw new MarketingError("CAPTION_TOO_LONG", 400, `El texto con hashtags puede tener hasta ${MAX_CAPTION} caracteres`);
  }
  return content;
}

/** Texto tal como se publica: descripción, hashtags y créditos de las tomas. */
export function fullCaption(idea: { caption: string; hashtags: string[]; credits?: string | null }): string {
  return [idea.caption, idea.hashtags.map((h) => `#${h}`).join(" "), idea.credits ?? ""].filter(Boolean).join("\n\n");
}

/** Cambios de estado que se hacen a mano. Publicar tiene su propio camino. */
export function canMove(from: IdeaStatus, to: IdeaStatus): boolean {
  const moves: Partial<Record<IdeaStatus, IdeaStatus[]>> = {
    idea: ["selected", "discarded"],
    selected: ["idea", "discarded"],
    ready: ["selected", "discarded"],
    discarded: ["idea"],
  };
  return moves[from]?.includes(to) ?? false;
}
