import { describe, expect, it } from "vitest";
import {
  canMove,
  followupDate,
  fromProspector,
  hourAr,
  mainChannel,
  messagesFor,
  parseInstagram,
  parsePhone,
  planToday,
  slimProspect,
  statsByCategory,
  todayAr,
  whatsappUrl,
  type QueueRow,
} from "./rules";

const raw = (over: Record<string, unknown> = {}) => ({
  business_name: "Autos Prueba",
  category: "concesionarias",
  city: "Junín",
  province: "Buenos Aires",
  phone: "0236 15-400-0000",
  socials: [],
  priority: "A",
  status: "PENDIENTE_DE_APROBACION",
  external_ids: { places: "place-1" },
  updated_at: "2026-09-18T17:21:40",
  audit: { source_extra: { rating: 4.6, user_rating_count: 80 } },
  ...over,
});

describe("teléfonos", () => {
  it("reconoce celulares y fijos como los escribe Google", () => {
    expect(parsePhone("0236 15-400-0000")).toEqual({ key: "2364000000", mobile: true });
    expect(parsePhone("02262 15-40-0000")).toEqual({ key: "2262400000", mobile: true });
    expect(parsePhone("011 15-4000-0000")).toEqual({ key: "1140000000", mobile: true });
    expect(parsePhone("02262 40-0000")).toEqual({ key: "2262400000", mobile: false });
    expect(parsePhone("+54 9 236 400-0000")).toEqual({ key: "2364000000", mobile: true });
    expect(parsePhone("40-0000")).toBeNull();
    expect(parsePhone(null)).toBeNull();
  });
  it("arma el link de WhatsApp con 9 solo para celulares", () => {
    expect(whatsappUrl({ phone_key: "2364000000", is_mobile: true }, "Hola, ¿va?")).toBe("https://wa.me/5492364000000?text=Hola%2C%20%C2%BFva%3F");
    expect(whatsappUrl({ phone_key: "2364000000", is_mobile: false }, "a")).toContain("/542364000000?");
    expect(whatsappUrl({ phone_key: null, is_mobile: false }, "a")).toBeNull();
  });
  it("saca la cuenta de Instagram", () => {
    expect(parseInstagram(["https://facebook.com/x", "https://instagram.com/Autos.Prueba?igshid=1"])).toBe("autos.prueba");
    expect(parseInstagram(["https://instagram.com/p/abc"])).toBeNull();
  });
});

describe("importación", () => {
  it("convierte la ficha, también después de achicarla", () => {
    const contact = fromProspector(raw());
    expect(contact).toMatchObject({ external_id: "place-1", is_mobile: true, reviews: 80, rating: 4.6, source_date: "2026-09-18", rank: 1080 });
    expect(fromProspector(slimProspect(raw()))).toEqual(contact);
  });
  it("deja afuera descartados, ya trabajados y sin contacto", () => {
    expect(fromProspector(raw({ priority: "DESCARTADO" }))).toBeNull();
    expect(fromProspector(raw({ status: "NO_INTERESADO" }))).toBeNull();
    expect(fromProspector(raw({ status: "CONTACTADO" }))).toBeNull();
    expect(fromProspector(raw({ phone: "", socials: [] }))).toBeNull();
    expect(fromProspector("basura")).toBeNull();
  });
  it("deja las llamadas para el final aunque tengan más reseñas", () => {
    const landline = fromProspector(raw({ phone: "0236 400-0000", audit: { source_extra: { user_rating_count: 9000 } } }))!;
    expect(mainChannel(landline)).toBe("call");
    expect(landline.rank).toBeLessThan(fromProspector(raw())!.rank);
  });
});

describe("mensajes", () => {
  it("elogia las reseñas solo si los datos lo respaldan", () => {
    const base = { category: "concesionarias", city: "Junín" };
    expect(messagesFor({ ...base, rating: 4.6, reviews: 80 }, "Matías Pérez").first).toContain("Soy Matías, de Magon Software");
    expect(messagesFor({ ...base, rating: 4.6, reviews: 80 }, "Matías").first).toContain("muy buenas reseñas");
    expect(messagesFor({ ...base, rating: 3.9, reviews: 80 }, "Matías").first).not.toContain("reseñas");
    expect(messagesFor({ ...base, rating: 5, reviews: 3 }, "Matías").first).toContain("negocios de Junín");
  });
  it("el primer mensaje no lleva links", () => {
    for (const category of ["concesionarias", "inmobiliarias", "gimnasios"]) {
      expect(messagesFor({ category, city: null, rating: null, reviews: 0 }, "").first).not.toMatch(/https?:|www\./);
    }
  });
});

describe("bandeja", () => {
  const MONDAY = "2026-12-28";
  const row = (id: string, over: Partial<QueueRow> = {}): QueueRow => ({ id, status: "pending", assigned_on: null, category: "concesionarias", ...over });
  it("completa hasta el límite, primero los que quedaron de otros días", () => {
    const rows = [row("a"), row("b"), row("viejo", { assigned_on: "2026-12-24" }), row("hoy", { assigned_on: MONDAY, status: "contacted" })];
    expect(planToday(rows, MONDAY, 3, [])).toEqual(["viejo", "a"]);
  });
  it("un descartado libera el lugar y un contactado no", () => {
    expect(planToday([row("x", { assigned_on: MONDAY, status: "discarded" }), row("a")], MONDAY, 1, [])).toEqual(["a"]);
    expect(planToday([row("x", { assigned_on: MONDAY, status: "contacted" }), row("a")], MONDAY, 1, [])).toEqual([]);
  });
  it("respeta los rubros y no suma los fines de semana", () => {
    expect(planToday([row("a"), row("b", { category: "gimnasios" })], MONDAY, 10, ["gimnasios"])).toEqual(["b"]);
    expect(planToday([row("a")], "2026-12-27", 10, [])).toEqual([]);
  });
  it("usa el día de Argentina", () => {
    const lateNight = new Date("2026-12-29T01:30:00Z");
    expect(todayAr(lateNight)).toBe(MONDAY);
    expect(hourAr(lateNight)).toBe(22);
  });
  it("corre el seguimiento al lunes si cae en fin de semana", () => {
    expect(followupDate("2026-12-28")).toBe("2027-01-01");
    expect(followupDate("2026-12-29")).toBe("2027-01-04");
  });
  it("quien dijo que no, no vuelve", () => {
    for (const to of ["pending", "contacted", "replied"] as const) expect(canMove("not_interested", to)).toBe(false);
    expect(canMove("contacted", "pending")).toBe(true);
  });
  it("cuenta por rubro solo los contactados", () => {
    const at = "2026-12-28T12:00:00Z";
    expect(
      statsByCategory([
        { category: "a", status: "replied", contacted_at: at },
        { category: "a", status: "not_interested", contacted_at: at },
        { category: "a", status: "discarded", contacted_at: null },
      ])
    ).toEqual([{ category: "a", contacted: 2, replied: 1, notInterested: 1, noReply: 0 }]);
  });
});
