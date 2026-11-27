/**
 * Rubros que busca el buscador de prospectos: cualquier comercio que venda productos.
 * `term` es lo que va entre comillas en la búsqueda; `demo` elige el catálogo de ejemplo de la demo
 * (ropa | comida | cosmetica | deco | general), así el cliente ve productos parecidos a los suyos.
 *
 * Quedan afuera los rubros que WhatsApp no permite vender por su plataforma (alcohol, tabaco,
 * medicamentos, armas, etc.): esos clientes no podrían usar el producto.
 */

export type DemoCatalog = "ropa" | "comida" | "cosmetica" | "deco" | "general";
export type Category = { id: string; name: string; term: string; demo: DemoCatalog };

export const CATEGORIES: ReadonlyArray<Category> = [
  { id: "ropa-mujer", name: "Ropa de mujer", term: "ropa de mujer", demo: "ropa" },
  { id: "indumentaria", name: "Indumentaria", term: "indumentaria", demo: "ropa" },
  { id: "ropa-infantil", name: "Ropa infantil", term: "ropa infantil", demo: "ropa" },
  { id: "calzado", name: "Calzado", term: "calzado", demo: "ropa" },
  { id: "lenceria", name: "Lencería", term: "lencería", demo: "ropa" },
  { id: "accesorios", name: "Accesorios y bijouterie", term: "bijouterie", demo: "ropa" },
  { id: "cosmetica", name: "Cosmética", term: "cosmética", demo: "cosmetica" },
  { id: "perfumeria", name: "Perfumería", term: "perfumería", demo: "cosmetica" },
  { id: "deco", name: "Deco y hogar", term: "deco hogar", demo: "deco" },
  { id: "regaleria", name: "Regalería", term: "regalería", demo: "deco" },
  { id: "velas", name: "Velas y aromas", term: "velas aromáticas", demo: "deco" },
  { id: "mates", name: "Mates y matería", term: "mates", demo: "deco" },
  { id: "bazar", name: "Bazar", term: "bazar", demo: "deco" },
  { id: "blanqueria", name: "Blanquería", term: "blanquería", demo: "deco" },
  { id: "plantas", name: "Plantas y vivero", term: "vivero plantas", demo: "deco" },
  { id: "pasteleria", name: "Pastelería", term: "pastelería", demo: "comida" },
  { id: "viandas", name: "Viandas", term: "viandas", demo: "comida" },
  { id: "dietetica", name: "Dietética", term: "dietética", demo: "comida" },
  { id: "panaderia", name: "Panadería", term: "panadería", demo: "comida" },
  { id: "jugueteria", name: "Juguetería", term: "juguetería", demo: "general" },
  { id: "libreria", name: "Librería", term: "librería", demo: "general" },
  { id: "bebes", name: "Artículos de bebé", term: "artículos para bebés", demo: "general" },
  { id: "mascotas", name: "Pet shop", term: "pet shop", demo: "general" },
  { id: "celulares", name: "Accesorios de celular", term: "accesorios celulares", demo: "general" },
  { id: "cotillon", name: "Cotillón", term: "cotillón", demo: "general" },
  { id: "artesanias", name: "Artesanías", term: "artesanías", demo: "deco" },
  { id: "bicicleteria", name: "Bicicletería", term: "bicicletería", demo: "general" },
  { id: "ferreteria", name: "Ferretería", term: "ferretería", demo: "general" },
];

export function findCategory(id: string): Category | null {
  return CATEGORIES.find((c) => c.id === id) ?? null;
}
