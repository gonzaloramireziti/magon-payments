import assert from "node:assert/strict";
import test from "node:test";
import { pickClip } from "./stock.mjs";

const file = (width, height) => ({ url: `https://cdn/${width}x${height}.mp4`, width, height });
const hit = (id, videos, duration = 10) => ({ id, duration, user: `autor${id}`, pageURL: `https://pixabay.com/videos/id-${id}/`, videos });
const wide = hit(1, { large: file(3840, 2160), medium: file(1920, 1080), small: file(1280, 720) });
const tall = hit(2, { large: file(2160, 3840), medium: file(1080, 1920), small: file(720, 1280) });

test("prefiere un vertical y el archivo más chico que alcance", () => {
  assert.equal(pickClip([wide, tall], new Set()).link, "https://cdn/1080x1920.mp4");
});

test("sin verticales usa uno horizontal", () => {
  assert.equal(pickClip([wide, tall], new Set([2])).link, "https://cdn/1920x1080.mp4");
});

test("descarta los usados, los cortos y los de baja resolución", () => {
  const small = hit(3, { large: { url: "", width: 0, height: 0 }, medium: file(1280, 720) });
  assert.equal(pickClip([wide, small, hit(4, tall.videos, 3)], new Set([1])), null);
});
