import { describe, expect, it } from "vitest";
import type { Scene } from "@/lib/marketing/rules";
import { estimateTimes } from "@/lib/marketing/video/captions";
import { voiceFiles } from "@/lib/marketing/video/voicetrack";

const scene = (text: string, highlight = ""): Scene => ({ text, highlight, cardTitle: "", cardSubtitle: "", footage: "" });

describe("voiceFiles", () => {
  const scenes = [scene("Un bar — en Ohio.", "en Ohio"), scene("Inventó la caja.")];
  const timings = scenes.map((s) => estimateTimes(s.text));
  const { guion, tiempos } = voiceFiles("Título", scenes, timings);

  it("ubica cada palabra en el tiempo de todo el video, sin contar signos sueltos", () => {
    expect(tiempos.palabras.map((p) => [p.texto, p.frase])).toEqual([["Un", 1], ["bar", 1], ["en", 1], ["Ohio.", 1], ["Inventó", 2], ["la", 2], ["caja.", 2]]);
    const [first, second] = [tiempos.frases[0], tiempos.frases[1]];
    expect(second.inicio).toBeCloseTo(timings[0].end + 0.25, 1);
    expect(tiempos.palabras[4].inicio).toBe(second.inicio);
    expect(first.fin).toBeLessThan(second.inicio);
    expect(tiempos.duracion).toBeGreaterThan(second.fin);
    for (const p of tiempos.palabras) expect(p.fin).toBeGreaterThan(p.inicio);
  });

  it("marca una sola palabra clave por frase", () => {
    expect(tiempos.palabras.filter((p) => p.clave).map((p) => p.texto)).toEqual(["Ohio."]);
    expect(guion.frases).toEqual([{ texto: "Un bar — en Ohio.", clave: "ohio", hook: true }, { texto: "Inventó la caja.", clave: "" }]);
  });
});
