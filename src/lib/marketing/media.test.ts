import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const load = () => import("./media");

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("PIXABAY_API_KEY", "clave-pixabay");
  vi.stubEnv("ELEVENLABS_API_KEY", "clave-voz");
  vi.stubEnv("ELEVENLABS_VOICE_ID", "voz1");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("tomas y voz", () => {
  it("avisa qué falta sin mostrar claves", async () => {
    vi.stubEnv("PIXABAY_API_KEY", "");
    vi.stubEnv("ELEVENLABS_VOICE_ID", "");
    const { marketingSetup, searchFootage, speak } = await load();
    expect(marketingSetup()).toMatchObject({ footage: false, voice: null });
    await expect(searchFootage("x")).rejects.toMatchObject({ code: "PIXABAY_NOT_CONFIGURED" });
    await expect(speak({ text: "x" })).rejects.toMatchObject({ code: "VOICE_NOT_CONFIGURED" });
  });

  it("devuelve las tomas sin archivos vacíos", async () => {
    const tiny = { url: "", width: 0, height: 0, thumbnail: "https://cdn/1.jpg" };
    const medium = { url: "https://cdn/1.mp4", width: 1080, height: 1920, size: 5 };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ hits: [{ id: 1, duration: 9, user: "Ana", tags: "shop, store", videos: { large: { url: "", width: 0, height: 0 }, medium, tiny } }] })));
    const { searchFootage } = await load();
    expect(await searchFootage("shop")).toEqual([
      { id: 1, duration: 9, author: "Ana", tags: "shop, store", thumbnail: "https://cdn/1.jpg", files: [{ url: "https://cdn/1.mp4", width: 1080, height: 1920 }] },
    ]);
  });

  it("un corte de red no filtra la clave", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => { throw new Error(`falló ${url}`); }));
    const { searchFootage } = await load();
    const error = await searchFootage("shop").catch((e: Error) => e);
    expect((error as Error).message).toBe("No se pudo conectar con Pixabay");
  });

  it("devuelve la voz con sus tiempos", async () => {
    const alignment = { characters: ["S", "í"], character_start_times_seconds: [0, 0.1], character_end_times_seconds: [0.1, 0.4] };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ audio_base64: "QQ==", alignment })));
    const { speak } = await load();
    expect(await speak({ text: "Sí" })).toEqual({ audio: "QQ==", voice: "voz1", characters: ["S", "í"], starts: [0, 0.1], end: 0.4 });
  });
});
