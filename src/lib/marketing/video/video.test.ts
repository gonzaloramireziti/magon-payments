import assert from "node:assert/strict";
import { expect, test } from "vitest";
import { estimateTimes, expandStarts, groupWords, splitWords, timeGroups } from "./captions";
import { pickClip, shorterQueries } from "./stock";

const text = "En 1974, un cajero de Ohio pasó un paquete de chicles por el primer escáner.";

test("resalta la frase aunque tenga puntuación pegada", () => {
  assert.deepEqual(splitWords(text, "1974").filter((w) => w.on).map((w) => w.word), ["1974,"]);
  assert.deepEqual(splitWords(text, "primer escáner").filter((w) => w.on).map((w) => w.word), ["primer", "escáner."]);
  assert.equal(splitWords(text, "").some((w) => w.on), false);
});

test("los grupos conservan todas las palabras y entran en pantalla", () => {
  const groups = groupWords(splitWords(text, "primer escáner"));
  assert.equal(groups.flat().map((w) => w.word).join(" "), text);
  assert.ok(groups.every((g) => g.map((w) => w.word).join(" ").length <= 40));
});

test("los tiempos cubren la escena sin huecos ni superposición", () => {
  const { starts, end } = estimateTimes(text);
  const timed = timeGroups(groupWords(splitWords(text)), starts, end);
  assert.equal(timed[0].from, 0);
  assert.equal(timed.at(-1)?.to, end);
  for (let i = 1; i < timed.length; i++) assert.equal(timed[i].from, timed[i - 1].to);
  assert.ok(timed.every((g) => g.to > g.from));
});

test("un emoji ocupa dos posiciones del texto", () => {
  expect(expandStarts(["a", "😀", "b"], [0, 1, 2])).toEqual([0, 1, 1, 2]);
});

const file = (width: number, height: number) => ({ url: `https://cdn/${width}x${height}.mp4`, width, height });
const video = (id: number, files: ReturnType<typeof file>[], duration = 10) => ({ id, duration, author: `autor${id}`, page: "", files });
const wide = video(1, [file(3840, 2160), file(1920, 1080), file(1280, 720)]);
const tall = video(2, [file(2160, 3840), file(1080, 1920), file(720, 1280)]);

test("prefiere una toma vertical y el archivo más chico que alcance", () => {
  expect(pickClip([wide, tall], new Set())?.url).toBe("https://cdn/1080x1920.mp4");
  expect(pickClip([wide, tall], new Set([2]))?.url).toBe("https://cdn/1920x1080.mp4");
});

test("descarta las usadas, las cortas y las de baja resolución", () => {
  expect(pickClip([wide, video(3, [file(1280, 720)]), video(4, tall.files, 3)], new Set([1]))).toBeNull();
});

test("al rehacer cambia de toma si hay otra", () => {
  const other = video(5, tall.files);
  expect(pickClip([tall, other], new Set(), 1)?.id).toBe(5);
  expect(pickClip([tall], new Set(), 1)?.id).toBe(2);
});

test("acorta la búsqueda sacando adjetivos", () => {
  expect(shorterQueries("old technical drawings")).toEqual(["old technical drawings", "technical drawings", "drawings"]);
});
