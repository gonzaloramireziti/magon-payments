import assert from "node:assert/strict";
import test from "node:test";
import { estimateTimes, groupWords, splitWords, timeGroups } from "./captions.mjs";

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
  assert.equal(timed.at(-1).to, end);
  for (let i = 1; i < timed.length; i++) assert.equal(timed[i].from, timed[i - 1].to);
  assert.ok(timed.every((g) => g.to > g.from));
});
