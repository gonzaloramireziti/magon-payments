import assert from "node:assert/strict";
import { createCanvas } from "@napi-rs/canvas";
import { expect, test, vi } from "vitest";
import { estimateTimes, expandStarts, groupWords, splitWords, timeGroups } from "./captions";
import { pickClips } from "./pick";
import { rankClips, shorterQueries } from "./stock";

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
const WIDE = [file(3840, 2160), file(1920, 1080), file(1280, 720)];
const TALL = [file(2160, 3840), file(1080, 1920), file(720, 1280)];
const video = (id: number, tags: string, files = WIDE, duration = 10) => ({ id, duration, author: `autor${id}`, tags, thumbnail: "", files });
const ids = (list: Array<{ id: number } | null>) => list.map((c) => c?.id);

test("una toma relacionada le gana a una vertical que no lo es", () => {
  const videos = [video(1, "lantern, snow, vintage", TALL), video(2, "cash register, shop"), video(3, "monkey, zoo", TALL)];
  expect(ids(rankClips(videos, "vintage cash register"))).toEqual([2, 1, 3]);
});

test("a igual relación prefiere la vertical y el archivo más chico que alcance", () => {
  const [first] = rankClips([video(1, "gears"), video(2, "gear", TALL)], "gears");
  expect(first).toMatchObject({ id: 2, url: "https://cdn/1080x1920.mp4" });
});

test("descarta las cortas y las de baja resolución", () => {
  expect(rankClips([video(1, "gear", [file(1280, 720)]), video(2, "gear", TALL, 3)], "gear")).toEqual([]);
});

const scene = (text: string, footage: string) => ({ text, footage, highlight: "", cardTitle: "", cardSubtitle: "" });

test("sin Claude no repite tomas entre escenas y avisa cuál quedó sin ninguna", async () => {
  const search = async (q: string) => (q === "nada" ? [] : [video(1, "coins"), video(2, "coins, bank")]);
  const picked = await pickClips([scene("a", "coins"), scene("b", "coins"), scene("c", "nada")], { search, apiKey: null, remake: false });
  expect(ids(picked)).toEqual([1, 2, undefined]);
});

test("si Claude rechaza todas, queda una de la última búsqueda y no una ya rechazada", async () => {
  const thumb = createCanvas(64, 36).toBuffer("image/png");
  const answers = [
    [{ scene: 1, option: 2, queries: [] }, { scene: 2, option: 0, queries: ["counting money", "coins"] }],
    [{ scene: 2, option: 0, queries: ["shop"] }],
    [{ scene: 2, option: 0, queries: [] }],
  ];
  let images = 0;
  vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
    if (!String(url).includes("anthropic")) return new Response(new Uint8Array(thumb));
    images += String(init?.body).split('"type":"image"').length - 1;
    const text = JSON.stringify({ scenes: answers.shift() });
    return Response.json({ id: "m", type: "message", role: "assistant", model: "x", content: [{ type: "text", text }], stop_reason: "end_turn", usage: {} });
  });
  const withThumb = (v: ReturnType<typeof video>) => ({ ...v, thumbnail: "https://cdn/t.png" });
  const searched: string[] = [];
  const search = async (q: string) => {
    searched.push(q);
    if (q === "shop") return [withThumb(video(9, "money")), withThumb(video(7, "shop"))];
    return q === "counting money" ? [withThumb(video(9, "money"))] : q === "coins" ? [withThumb(video(8, "coins"))] : [withThumb(video(1, q)), withThumb(video(2, q))];
  };
  const picked = await pickClips([scene("a", "register"), scene("b", "sales")], { search, apiKey: "k", remake: false });
  vi.unstubAllGlobals();
  expect(ids(picked)).toEqual([2, 7]);
  expect(searched).toEqual(expect.arrayContaining(["counting money", "coins", "shop"]));
  expect(images).toBe(4);
});

test("acorta la búsqueda sacando adjetivos", () => {
  expect(shorterQueries("old technical drawings")).toEqual(["old technical drawings", "technical drawings", "drawings"]);
});
