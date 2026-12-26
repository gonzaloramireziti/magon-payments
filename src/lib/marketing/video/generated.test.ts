import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/env", () => ({ falKey: "clave" }));
import { clipSeconds, realisticCost } from "@/lib/marketing/rules";
import { generateClips } from "./generated";

const scene = (text: string) => ({ text, footage: "coins", highlight: "", cardTitle: "", cardSubtitle: "" });
const Q = "https://queue.fal.run/fal-ai/kling-video/requests";

/** `outcomes[prompt]`: lo que pasa con ese pedido. */
function fakeFal(outcomes: Record<string, "ok" | "error" | "forbidden" | "never">) {
  const calls: Array<{ method: string; url: string; body?: Record<string, unknown> }> = [];
  const jobs: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
    calls.push({ method: init.method ?? "GET", url, body });
    if (init.method === "POST") {
      const prompt = String(body!.prompt);
      if (outcomes[prompt] === "forbidden") return new Response("no", { status: 403 });
      const id = jobs.push(prompt) - 1;
      return Response.json({ status_url: `${Q}/${id}/status`, response_url: `${Q}/${id}`, cancel_url: `${Q}/${id}/cancel` });
    }
    const id = Number(url.split("/requests/")[1].split("/")[0]);
    const outcome = outcomes[jobs[id]] ?? "ok";
    if (init.method === "PUT") return Response.json({ status: "OK" });
    if (url.endsWith("/status")) return Response.json(outcome === "never" ? { status: "IN_PROGRESS" } : { status: "COMPLETED", ...(outcome === "error" && { error: "x" }) });
    return Response.json({ video: { url: `https://v3b.fal.media/${id}.mp4` } });
  });
  return calls;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function run(promise: Promise<string[]>) {
  const result = promise.then((value) => ({ value, error: null }), (error: Error) => ({ value: null, error }));
  await vi.advanceTimersByTimeAsync(11 * 60_000);
  return result;
}

test("pide cada toma vertical, sin sonido y con la duración de la voz", async () => {
  const calls = fakeFal({});
  const { value } = await run(generateClips([scene("a"), scene("b")], [2.1, 4.3], ["p1", "p2"]));
  expect(value).toEqual(["https://v3b.fal.media/0.mp4", "https://v3b.fal.media/1.mp4"]);
  expect(calls.filter((c) => c.method === "POST").map((c) => c.body)).toEqual([
    { prompt: "p1", duration: "3", aspect_ratio: "9:16", generate_audio: false },
    { prompt: "p2", duration: "5", aspect_ratio: "9:16", generate_audio: false },
  ]);
});

test("si el generador rechaza una toma, prueba una vez con un pedido más simple", async () => {
  const calls = fakeFal({ p1: "error" });
  const { value } = await run(generateClips([scene("a")], [4], ["p1"]));
  expect(value).toHaveLength(1);
  expect(calls.filter((c) => c.method === "POST")).toHaveLength(2);
});

test("si una falla del todo, cancela las que siguen en curso", async () => {
  const calls = fakeFal({ p1: "forbidden", p2: "never" });
  const { error } = await run(generateClips([scene("a"), scene("b")], [4, 4], ["p1", "p2"]));
  expect(error?.message).toContain("FAL_KEY");
  expect(calls.some((c) => c.method === "PUT")).toBe(true);
});

test("no espera para siempre", async () => {
  fakeFal({ p1: "never" });
  const { error } = await run(generateClips([scene("a")], [4], ["p1"]));
  expect(error?.message).toContain("tardando");
});

test("el costo respeta el mínimo y el máximo del generador", () => {
  expect([clipSeconds(0.5), clipSeconds(4.1), clipSeconds(40)]).toEqual([3, 5, 15]);
  expect(realisticCost([scene("hola"), scene("hola")])).toBeCloseTo(6 * 0.084);
});
