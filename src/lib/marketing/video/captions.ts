// Subtítulos: corte en grupos de palabras y tiempos. Funciones puras.

export type Word = { word: string; start: number; end: number; on: boolean };
export type Timing = { starts: number[]; end: number };
export type TimedGroup = { words: Word[]; from: number; to: number };

const strip = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** Palabras del texto con su posición y si van resaltadas. */
export function splitWords(text: string, highlight = ""): Word[] {
  const words = [...text.matchAll(/\S+/g)].map((m) => ({ word: m[0], start: m.index, end: m.index + m[0].length, on: false }));
  const target = highlight.split(/\s+/).map(strip).filter(Boolean);
  if (target.length) {
    for (let i = 0; i + target.length <= words.length; i++) {
      if (target.every((t, k) => strip(words[i + k].word) === t)) {
        for (let k = 0; k < target.length; k++) words[i + k].on = true;
        break;
      }
    }
  }
  return words;
}

/** Grupos que se muestran juntos: hasta `max` letras, cortando en la puntuación. */
export function groupWords(words: Word[], max = 30): Word[][] {
  const groups: Word[][] = [];
  let current: Word[] = [];
  const size = (list: Word[]) => list.reduce((n, w) => n + w.word.length + 1, -1);
  for (const word of words) {
    const joined = current.length > 0 && current.at(-1)!.on && word.on;
    if (current.length && size([...current, word]) > max && !joined) {
      groups.push(current);
      current = [];
    }
    current.push(word);
    if (/[.,;:!?…]$/.test(word.word) && size(current) >= 8) {
      groups.push(current);
      current = [];
    }
  }
  if (current.length) groups.push(current);
  return groups;
}

/** Tiempos por letra cuando no hay voz: velocidad de lectura cómoda. */
export function estimateTimes(text: string, charsPerSecond = 14): Timing {
  return { starts: [...text].map((_, i) => i / charsPerSecond), end: Math.max(1.8, text.length / charsPerSecond) };
}

/** Grupos con inicio y fin en segundos. Cada uno queda hasta que entra el siguiente. */
export function timeGroups(groups: Word[][], starts: number[], sceneEnd: number): TimedGroup[] {
  return groups.map((words, i) => ({
    words,
    from: i === 0 ? 0 : starts[words[0].start],
    to: i === groups.length - 1 ? sceneEnd : starts[groups[i + 1][0].start],
  }));
}

/** ElevenLabs da un tiempo por carácter; acá se pasa a posiciones del texto (un emoji ocupa dos). */
export function expandStarts(characters: string[], starts: number[]): number[] {
  return characters.flatMap((c, i) => Array.from({ length: c.length }, () => starts[i]));
}
