import assert from "node:assert/strict";
import test from "node:test";
import { pickClip } from "./stock.mjs";

const file = (width, height) => ({ url: `https://cdn/${width}x${height}.mp4`, width, height });
const hit = (id, files, duration = 10) => ({ id, duration, author: `autor${id}`, page: `https://pixabay.com/videos/id-${id}/`, files });
const wide = hit(1, [file(3840, 2160), file(1920, 1080), file(1280, 720)]);
const tall = hit(2, [file(2160, 3840), file(1080, 1920), file(720, 1280)]);

test("prefiere un vertical y el archivo más chico que alcance", () => {
  assert.equal(pickClip([wide, tall], new Set()).link, "https://cdn/1080x1920.mp4");
});

test("sin verticales usa uno horizontal", () => {
  assert.equal(pickClip([wide, tall], new Set([2])).link, "https://cdn/1920x1080.mp4");
});

test("descarta los usados, los cortos y los de baja resolución", () => {
  const small = hit(3, [file(1280, 720)]);
  assert.equal(pickClip([wide, small, hit(4, tall.files, 3)], new Set([1])), null);
});
