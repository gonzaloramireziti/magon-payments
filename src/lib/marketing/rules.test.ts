import { describe, expect, it } from "vitest";
import { canMove, fullCaption, MAX_CAPTION, parseIdea, parseSchedule } from "./rules";

const scene = { text: "En 1974 se escaneó el primer producto.", highlight: "1974", cardTitle: "Ohio", cardSubtitle: "Estados Unidos", footage: "barcode scanner" };
const base = { title: "El primer código de barras", scenes: [scene], caption: "Una historia.", hashtags: ["#Comercio", "pymes", "pymes"], facts: ["Fue en 1974"] };

describe("ideas de marketing", () => {
  it("limpia hashtags repetidos y con numeral", () => {
    expect(parseIdea(base).hashtags).toEqual(["Comercio", "pymes"]);
  });
  it("descarta un resaltado que no está en la frase", () => {
    expect(parseIdea({ ...base, scenes: [{ ...scene, highlight: "1980" }] }).scenes[0].highlight).toBe("");
    expect(parseIdea(base).scenes[0].highlight).toBe("1974");
  });
  it("rechaza ideas sin título, sin guion o con texto demasiado largo", () => {
    expect(() => parseIdea({ ...base, title: " " })).toThrow("título");
    expect(() => parseIdea({ ...base, scenes: [{ text: "" }] })).toThrow("escena");
    expect(() => parseIdea({ ...base, caption: "a".repeat(MAX_CAPTION) })).toThrow("caracteres");
  });
  it("arma el texto que se publica", () => {
    expect(fullCaption({ caption: "Hola", hashtags: ["a", "b"], credits: "Tomas: X (Pixabay)" })).toBe("Hola\n\n#a #b\n\nTomas: X (Pixabay)");
    expect(fullCaption({ caption: "Hola", hashtags: [], credits: null })).toBe("Hola");
  });
  it("programa solo a futuro y hasta 90 días antes", () => {
    const now = Date.parse("2026-12-28T12:00:00Z");
    expect(parseSchedule("2026-12-29T09:30:00-03:00", now)).toBe("2026-12-29T12:30:00.000Z");
    expect(() => parseSchedule("2026-12-28T12:00:00Z", now)).toThrow("ya pasó");
    expect(() => parseSchedule("2027-06-01T12:00:00Z", now)).toThrow("90 días");
    expect(() => parseSchedule("mañana", now)).toThrow("día y la hora");
    expect(() => parseSchedule(null, now)).toThrow("día y la hora");
  });
  it("no deja publicar ni marcar listo a mano", () => {
    expect(canMove("idea", "selected")).toBe(true);
    expect(canMove("selected", "ready")).toBe(false);
    expect(canMove("ready", "published")).toBe(false);
    expect(canMove("published", "idea")).toBe(false);
  });
});
