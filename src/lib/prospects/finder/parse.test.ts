import { describe, expect, it } from "vitest";
import { CATEGORIES, findCategory } from "./categories";
import { LOCALITIES, findLocality, mentionsExcludedLocality } from "./localities";
import { buildQuery, extractDisplayName, extractHandle, nextCombos, scoreHit, toCandidates } from "./parse";
import { demoUrl, findProjectType, firstMessage } from "./project-types";

const type = findProjectType("whatsapp-checkout")!;
const lanus = findLocality("lanus")!;
const ropa = findCategory("ropa-mujer")!;

describe("localidades", () => {
  it("no incluye Nueve de Julio", () => {
    expect(LOCALITIES.some((l) => /julio/i.test(l.name))).toBe(false);
    expect(LOCALITIES.length).toBe(134); // 135 partidos menos Nueve de Julio;
  });

  it("detecta 9 de Julio como localidad pero no como calle", () => {
    expect(mentionsExcludedLocality("Showroom en 9 de Julio, Buenos Aires")).toBe(true);
    expect(mentionsExcludedLocality("Envíos a todo Nueve de Julio")).toBe(true);
    expect(mentionsExcludedLocality("#9dejulio #ropa")).toBe(true);
    expect(mentionsExcludedLocality("Local en Av. 9 de Julio 1200, Lanús")).toBe(false);
    expect(mentionsExcludedLocality("calle 9 de Julio 455 - Quilmes")).toBe(false);
    expect(mentionsExcludedLocality("Ropa de mujer en Lanús")).toBe(false);
  });

  it("usa la ciudad cabecera cuando rinde más", () => {
    expect(findLocality("general-pueyrredon")?.term).toBe("Mar del Plata");
  });
});

describe("buildQuery", () => {
  it("arma la búsqueda acotada a Instagram", () => {
    const q = buildQuery(type, ropa, lanus);
    expect(q).toContain("site:instagram.com");
    expect(q).toContain('"ropa de mujer"');
    expect(q).toContain('"Lanús"');
    expect(q).toContain('-"9 de julio"');
  });
});

describe("extractHandle", () => {
  it("lee la cuenta del perfil", () => {
    expect(extractHandle({ title: "Lola Ropa", url: "https://www.instagram.com/lola.ropa/", snippet: "" })).toBe("lola.ropa");
  });
  it("lee la cuenta de un post con la URL nueva", () => {
    expect(extractHandle({ title: "x", url: "https://www.instagram.com/lola.ropa/p/C123abc/", snippet: "" })).toBe("lola.ropa");
  });
  it("si la URL es /p/, la saca del título", () => {
    expect(extractHandle({ title: "Lola Ropa (@Lola.Ropa) • Instagram", url: "https://www.instagram.com/p/C123/", snippet: "" })).toBe("lola.ropa");
  });
  it("ignora rutas que no son cuentas y otros sitios", () => {
    expect(extractHandle({ title: "Explore", url: "https://www.instagram.com/explore/tags/ropa/", snippet: "" })).toBeNull();
    expect(extractHandle({ title: "Algo", url: "https://lola.com.ar/", snippet: "" })).toBeNull();
  });
});

describe("extractDisplayName", () => {
  it("limpia el título de Instagram", () => {
    expect(extractDisplayName("Lola Ropa (@lola.ropa) • Fotos y videos de Instagram")).toBe("Lola Ropa");
    expect(extractDisplayName("Lola Ropa (@lola.ropa) • Instagram photos and videos")).toBe("Lola Ropa");
    expect(extractDisplayName("Instagram")).toBeNull();
  });
});

describe("scoreHit", () => {
  it("suma por vender por DM y WhatsApp", () => {
    const r = scoreHit(type, { title: "Lola", url: "", snippet: "Ropa de mujer 🌸 Envíos a todo el país. Precios por privado. Pedidos por WhatsApp. Lanús" }, lanus);
    expect(r.hasSolution).toBe(false);
    expect(r.score).toBeGreaterThanOrEqual(80);
    expect(r.signals).toContain("Pedidos por WhatsApp");
  });
  it("resta si ya tiene tienda online", () => {
    const r = scoreHit(type, { title: "Lola", url: "", snippet: "Comprá online en lolaropa.mitiendanube.com · Envíos" }, lanus);
    expect(r.hasSolution).toBe(true);
    expect(r.score).toBeLessThan(30);
  });
});

describe("toCandidates", () => {
  it("deduplica por cuenta, descarta 9 de Julio y ordena por puntaje", () => {
    const list = toCandidates(
      type,
      [
        { title: "Lola (@lola.ropa)", url: "https://www.instagram.com/lola.ropa/", snippet: "Ropa" },
        { title: "Lola (@lola.ropa)", url: "https://www.instagram.com/lola.ropa/p/1/", snippet: "Envíos. Precios por privado. WhatsApp" },
        { title: "Mia", url: "https://www.instagram.com/mia.store/", snippet: "Showroom en 9 de Julio, Bs As" },
        { title: "Zoe", url: "https://www.instagram.com/zoe.deco/", snippet: "Deco" },
      ],
      lanus
    );
    expect(list.map((c) => c.handle)).toEqual(["lola.ropa", "zoe.deco"]);
    expect(list[0].profileUrl).toBe("https://www.instagram.com/lola.ropa/");
  });
});

describe("nextCombos", () => {
  it("empieza por prioridad 1 y no repite lo ya buscado", () => {
    const first = nextCombos(LOCALITIES, CATEGORIES, [], 3);
    expect(first.every((c) => c.locality.priority === 1)).toBe(true);
    const done = first.map((c) => ({ localityId: c.locality.id, categoryId: c.category.id }));
    const second = nextCombos(LOCALITIES, CATEGORIES, done, 3);
    for (const c of second) expect(done).not.toContainEqual({ localityId: c.locality.id, categoryId: c.category.id });
  });
  it("respeta localidad y rubro fijos", () => {
    const combos = nextCombos(LOCALITIES, CATEGORIES, [], 50, { localityId: "lanus" });
    expect(combos.every((c) => c.locality.id === "lanus")).toBe(true);
    expect(combos.length).toBe(CATEGORIES.length);
  });
});

describe("demo y mensaje", () => {
  it("personaliza la demo y el mensaje", () => {
    const url = demoUrl("https://pay.magon.com", type, { name: "Lola Ropa", category: ropa });
    expect(url).toBe("https://pay.magon.com/prospects/whatsapp-checkout?n=Lola+Ropa&r=ropa");
    const msg = firstMessage(type, "Lola Ropa", url);
    expect(msg).toContain("Lola Ropa");
    expect(msg).toContain(url);
  });
});
