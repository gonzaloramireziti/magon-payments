import path from "node:path";
import type { Scene } from "@/lib/marketing/rules";
import { splitWords, type Timing } from "@/lib/marketing/video/captions";
import { exactAudio, ffmpeg, FPS, GAP, RATE } from "@/lib/marketing/video/render";

/** Silencio al final, para que la última imagen respire. */
const TAIL = 0.8;

const round = (n: number) => Math.round(n * 1000) / 1000;
const letters = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/** El motor marca una sola palabra por frase: la más larga de lo resaltado. */
const keyword = (highlight: string) => highlight.split(/\s+/).map(letters).sort((a, b) => b.length - a.length)[0] ?? "";

const sceneFrames = (timing: Timing) => Math.ceil((timing.end + GAP) * FPS);

/** Guion y tiempos de cada palabra, en el formato que lee el motor de animación. */
export function voiceFiles(title: string, scenes: Scene[], timings: Timing[]) {
  let offset = 0;
  const frases: Array<{ n: number; texto: string; clave: string | null; inicio: number; fin: number }> = [];
  const palabras: Array<{ texto: string; inicio: number; fin: number; frase: number; clave: boolean }> = [];
  scenes.forEach((scene, index) => {
    const { starts, end } = timings[index];
    const key = keyword(scene.highlight);
    const words = splitWords(scene.text).filter((w) => letters(w.word));
    for (const w of words) {
      palabras.push({
        texto: w.word,
        inicio: round(offset + starts[w.start]),
        fin: round(offset + (starts[w.end] ?? end)),
        frase: index + 1,
        clave: key !== "" && letters(w.word) === key,
      });
    }
    frases.push({ n: index + 1, texto: scene.text, clave: key || null, inicio: round(offset + (starts[words[0]?.start ?? 0] ?? 0)), fin: round(offset + end) });
    offset += sceneFrames(timings[index]) / FPS;
  });
  return {
    guion: { titulo: title, idioma: "es", subtitulos: "arriba", frases: scenes.map((s, i) => ({ texto: s.text, clave: keyword(s.highlight), ...(i === 0 ? { hook: true } : {}) })) },
    tiempos: { firma: "panel", duracion: round(offset + TAIL), frases, palabras },
  };
}

/** Une las voces de las escenas en un solo archivo, con los mismos tiempos que `voiceFiles`. */
export async function joinVoices(dir: string, voices: Array<{ audio: string; timing: Timing }>): Promise<string> {
  const file = path.join(dir, "voz.wav");
  const parts = voices.map(({ timing }, i) => exactAudio(i, sceneFrames(timing)).replace("[a]", `[a${i}]`));
  const all = voices.map((_, i) => `[a${i}]`).join("");
  await ffmpeg([
    ...voices.flatMap(({ audio }) => ["-i", audio]),
    ...["-filter_complex", `${parts.join(";")};${all}concat=n=${voices.length}:v=0:a=1,apad=pad_dur=${TAIL}[out]`],
    ...["-map", "[out]", "-ar", String(RATE), "-ac", "1", "-c:a", "pcm_s16le", file],
  ]);
  return file;
}
