/**
 * Partidos de la provincia de Buenos Aires para el buscador de prospectos.
 *
 * - `term`: cómo se busca (a veces la ciudad cabecera rinde más que el nombre del partido).
 * - `priority`: 1 = conurbano y ciudades grandes (más comercios por búsqueda), 2 = interior.
 *   El buscador automático recorre primero los de prioridad 1.
 *
 * Nueve de Julio queda afuera a propósito (pedido comercial). Para excluir otro partido, sumalo a
 * EXCLUDED_LOCALITIES: no aparece para elegir y los resultados que lo mencionan se descartan.
 */

export type Locality = { id: string; name: string; term: string; priority: 1 | 2 };

export const EXCLUDED_LOCALITIES: ReadonlyArray<{ name: string; pattern: RegExp }> = [
  // «9 de Julio» también es el nombre de muchas calles y avenidas: solo cuenta si no viene después
  // de «calle», «av.», etc. (ej. «Av. 9 de Julio 1200, Lanús» no se descarta).
  { name: "Nueve de Julio", pattern: /(?<!\b(?:calle|av|avda|avenida|bv|boulevard|bulevar|diagonal|pasaje)\.?\s)\b(?:9|nueve)\s*de\s*julio\b/i },
  { name: "Nueve de Julio", pattern: /#?(?:9|nueve)dejulio\b/i },
];

const CONURBANO_Y_GRANDES = new Set([
  "Almirante Brown", "Avellaneda", "Berazategui", "Esteban Echeverría", "Ezeiza", "Florencio Varela",
  "General San Martín", "Hurlingham", "Ituzaingó", "José C. Paz", "La Matanza", "Lanús", "Lomas de Zamora",
  "Malvinas Argentinas", "Merlo", "Moreno", "Morón", "Quilmes", "San Fernando", "San Isidro", "San Miguel",
  "Tigre", "Tres de Febrero", "Vicente López",
  "La Plata", "General Pueyrredón", "Bahía Blanca", "Tandil", "Pilar", "Escobar", "Olavarría", "Junín",
  "Pergamino", "Luján", "Zárate", "Campana", "San Nicolás", "Necochea", "Azul",
]);

// Partidos cuyo nombre rinde poco en las búsquedas: se usa la ciudad cabecera.
const SEARCH_TERM: Record<string, string> = {
  "General Pueyrredón": "Mar del Plata",
  "La Costa": "San Clemente del Tuyú",
  "General Juan Madariaga": "Madariaga",
  "Patagones": "Carmen de Patagones",
  "Coronel Rosales": "Punta Alta",
  "Adolfo Alsina": "Carhué",
  "Mar Chiquita": "Santa Clara del Mar",
  "Tordillo": "General Conesa",
  "Punta Indio": "Verónica",
  "Malvinas Argentinas": "Los Polvorines",
  "General Paz": "Ranchos",
  "Florentino Ameghino": "Ameghino",
  "Leandro N. Alem": "Vedia",
  "Pellegrini": "Pellegrini Buenos Aires",
  "Pila": "Pila Buenos Aires",
  "Monte": "San Miguel del Monte",
  "Colón": "Colón Buenos Aires",
  "Rivadavia": "América Buenos Aires",
  "Saavedra": "Pigüé",
  "Hipólito Yrigoyen": "Henderson",
  "General Guido": "General Guido Buenos Aires",
  "Brandsen": "Coronel Brandsen",
  "Veinticinco de Mayo": "25 de Mayo Buenos Aires",
};

const PARTIDOS = [
  "Adolfo Alsina", "Adolfo Gonzales Chaves", "Alberti", "Almirante Brown", "Arrecifes", "Avellaneda", "Ayacucho",
  "Azul", "Bahía Blanca", "Balcarce", "Baradero", "Benito Juárez", "Berazategui", "Berisso", "Bolívar", "Bragado",
  "Brandsen", "Campana", "Cañuelas", "Capitán Sarmiento", "Carlos Casares", "Carlos Tejedor", "Carmen de Areco",
  "Castelli", "Chacabuco", "Chascomús", "Chivilcoy", "Colón", "Coronel Dorrego", "Coronel Pringles",
  "Coronel Rosales", "Coronel Suárez", "Daireaux", "Dolores", "Ensenada", "Escobar", "Esteban Echeverría",
  "Exaltación de la Cruz", "Ezeiza", "Florencio Varela", "Florentino Ameghino", "General Alvarado",
  "General Alvear", "General Arenales", "General Belgrano", "General Guido", "General Juan Madariaga",
  "General La Madrid", "General Las Heras", "General Lavalle", "General Paz", "General Pinto",
  "General Pueyrredón", "General Rodríguez", "General San Martín", "General Viamonte", "General Villegas",
  "Guaminí", "Hipólito Yrigoyen", "Hurlingham", "Ituzaingó", "José C. Paz", "Junín", "La Costa", "La Matanza",
  "La Plata", "Lanús", "Laprida", "Las Flores", "Leandro N. Alem", "Lezama", "Lincoln", "Lobería", "Lobos",
  "Lomas de Zamora", "Luján", "Magdalena", "Maipú", "Malvinas Argentinas", "Mar Chiquita", "Marcos Paz",
  "Mercedes", "Merlo", "Monte", "Monte Hermoso", "Moreno", "Morón", "Navarro", "Necochea", "Olavarría",
  "Patagones", "Pehuajó", "Pellegrini", "Pergamino", "Pila", "Pilar", "Pinamar", "Presidente Perón", "Puan",
  "Punta Indio", "Quilmes", "Ramallo", "Rauch", "Rivadavia", "Rojas", "Roque Pérez", "Saavedra", "Saladillo",
  "Salliqueló", "Salto", "San Andrés de Giles", "San Antonio de Areco", "San Cayetano", "San Fernando",
  "San Isidro", "San Miguel", "San Nicolás", "San Pedro", "San Vicente", "Suipacha", "Tandil", "Tapalqué",
  "Tigre", "Tordillo", "Tornquist", "Trenque Lauquen", "Tres Arroyos", "Tres de Febrero", "Tres Lomas",
  "Veinticinco de Mayo", "Vicente López", "Villa Gesell", "Villarino", "Zárate",
  // "Nueve de Julio": excluido (ver EXCLUDED_LOCALITIES).
];

export function slugify(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export const LOCALITIES: ReadonlyArray<Locality> = PARTIDOS.map((name) => ({
  id: slugify(name),
  name,
  term: SEARCH_TERM[name] ?? name,
  priority: CONURBANO_Y_GRANDES.has(name) ? 1 : 2,
}));

export function findLocality(id: string): Locality | null {
  return LOCALITIES.find((l) => l.id === id) ?? null;
}

/** True si el texto ubica al comercio en una localidad excluida. */
export function mentionsExcludedLocality(text: string): boolean {
  return EXCLUDED_LOCALITIES.some((e) => e.pattern.test(text));
}
