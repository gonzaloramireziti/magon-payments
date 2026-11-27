/**
 * Tipos de proyecto que se venden con el buscador de prospectos. Cada uno tiene su demo en
 * `public/prospects/<id>/index.html` (se abre en `/prospects/<id>`), las palabras que suman en la
 * búsqueda, las señales de que el comercio ya lo tiene resuelto y el mensaje de primer contacto.
 *
 * Para sumar un tipo nuevo: una entrada acá + su carpeta en public/prospects/.
 */

import type { Category } from "./categories";

export type ProjectType = {
  id: string;
  label: string;
  /** Título con el que se crea el prospecto al levantarlo. */
  projectTitle: string;
  /** Ruta pública de la demo. */
  demoPath: string;
  /** Se agregan a la búsqueda con OR: indican que el comercio vende por mensajes. */
  intentTerms: string[];
  /** Señales a favor (vende por DM/WhatsApp) con su peso. */
  positive: Array<{ label: string; pattern: RegExp; weight: number }>;
  /** Señales de que ya tiene tienda online: el prospecto pierde interés. */
  hasSolution: Array<{ label: string; pattern: RegExp }>;
  /** Mensaje de primer contacto (DM manual). {nombre} y {demo} se reemplazan. */
  message: string;
};

export const PROJECT_TYPES: ReadonlyArray<ProjectType> = [
  {
    id: "whatsapp-checkout",
    label: "WhatsApp Checkout Commerce",
    projectTitle: "Tienda online con carrito a WhatsApp",
    demoPath: "/prospects/whatsapp-checkout",
    intentTerms: ["envíos", "pedidos", "\"por privado\"", "whatsapp"],
    positive: [
      { label: "Hace envíos", pattern: /\benv[ií]os?\b|\benviamos\b/i, weight: 10 },
      { label: "Precios o consultas por privado", pattern: /por\s+(privado|dm|md|mensaje)|consult(a|á|as|ar)\s+(precio|por)|precios?\s+por\s+(privado|dm|md)|\bmd\b|\bdm\b/i, weight: 15 },
      { label: "Pedidos por WhatsApp", pattern: /whats\s?app|\bwsp\b|\bwpp\b|\bwhatsapp\b|\+?54\s?9?\s?11|\b11[\s-]?\d{4}[\s-]?\d{4}\b/i, weight: 15 },
      { label: "Toma pedidos", pattern: /\bpedidos?\b|encarg(o|os|á|ar)/i, weight: 10 },
      { label: "Showroom o local", pattern: /showroom|\blocal\b|retiro|punto de (entrega|retiro)/i, weight: 5 },
      { label: "Venta por mayor", pattern: /por\s+mayor|mayorista/i, weight: 5 },
      { label: "Emprendimiento", pattern: /emprend|hecho a mano|artesanal/i, weight: 5 },
    ],
    hasSolution: [
      { label: "Tiene Tiendanube", pattern: /tiendanube|mitiendanube|nuvemshop/i },
      { label: "Tiene Shopify", pattern: /shopify|myshopify/i },
      { label: "Tiene Empretienda", pattern: /empretienda/i },
      { label: "Tiene Mercado Shops", pattern: /mercadoshops/i },
      { label: "Tiene tienda online", pattern: /tienda\s+online|compr[aá]\s+online|compra\s+online|carrito/i },
      { label: "Tiene sitio web", pattern: /\bwww\.[a-z0-9-]+\.|https?:\/\/(?!(www\.)?(instagram|wa|api\.whatsapp|linktr|facebook)\.)[a-z0-9-]+\.[a-z]{2,}|\b[a-z0-9-]+\.com\.ar\b/i },
    ],
    message:
      "¡Hola! 👋 Vi la cuenta de {nombre} y me encantó lo que hacen. Les armé un ejemplo de cómo se vería " +
      "su catálogo online: el cliente elige, arma el carrito y el pedido les llega listo al WhatsApp, " +
      "sin pasar precios uno por uno. Lo pueden ver acá: {demo}\n¿Les cuento cómo sería para ustedes?",
  },
];

export function findProjectType(id: string): ProjectType | null {
  return PROJECT_TYPES.find((p) => p.id === id) ?? null;
}

/** Link a la demo personalizada con el nombre del comercio y el catálogo de su rubro. */
export function demoUrl(baseUrl: string, type: ProjectType, opts: { name?: string | null; category?: Category | null }): string {
  const url = new URL(type.demoPath, baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`);
  if (opts.name) url.searchParams.set("n", opts.name.slice(0, 60));
  if (opts.category) url.searchParams.set("r", opts.category.demo);
  return url.toString();
}

/** Mensaje de primer contacto listo para pegar en el DM. */
export function firstMessage(type: ProjectType, name: string, demo: string): string {
  return type.message.replaceAll("{nombre}", name).replaceAll("{demo}", demo);
}
