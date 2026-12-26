import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import ffmpegPath from "ffmpeg-static";
import type { Scene } from "@/lib/marketing/rules";
import { groupWords, splitWords, timeGroups, type Timing } from "@/lib/marketing/video/captions";
import { caption, card, endCard, gradient, H, W } from "@/lib/marketing/video/draw";

export const FPS = 30;
export const RATE = 48_000;
const END_SECONDS = 2;
/** Silencio entre escenas. */
export const GAP = 0.25;
/** Una escena tarda segundos: más que esto es que ffmpeg se colgó. */
const STEP_TIMEOUT_MS = 90_000;
const VIDEO = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-maxrate", "12M", "-bufsize", "24M", "-pix_fmt", "yuv420p", "-r", String(FPS)];
const SILENCE = ["-f", "lavfi", "-i", `anullsrc=r=${RATE}:cl=stereo`];

/** Toma y voz de una escena, ya en disco. */
export type Material = { clip: string; audio: string | null; timing: Timing };

export async function ffmpeg(args: string[]): Promise<void> {
  if (!ffmpegPath) throw new Error("ffmpeg no está instalado");
  const binary = ffmpegPath;
  await new Promise<void>((resolve, reject) => {
    const child = spawn(binary, ["-y", "-hide_banner", "-loglevel", "error", ...args], { stdio: ["ignore", "ignore", "pipe"], timeout: STEP_TIMEOUT_MS });
    let log = "";
    child.stderr.on("data", (chunk) => (log += chunk));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg falló: ${log.trim().slice(-1500)}`))));
  });
}

/** Video y audio van en archivos separados, con la misma duración exacta, para unirlos sin recomprimir. */
const outputs = (video: string, audio: string, frames: number, part: string) => [
  ...["-map", video, "-t", String(frames / FPS), "-frames:v", String(frames), ...VIDEO, `${part}.mp4`],
  ...["-map", audio, "-t", String(frames / FPS), "-c:a", "pcm_s16le", `${part}.wav`],
];
export const exactAudio = (input: number, frames: number) =>
  `[${input}:a]aresample=${RATE},aformat=channel_layouts=stereo,apad,atrim=end_sample=${(frames * RATE) / FPS}[a]`;

/** Arma el video en `dir`. `prepare` se pide de a una escena, mientras se codifica la anterior. */
export async function renderVideo(
  dir: string,
  scenes: Scene[],
  prepare: (index: number) => Promise<Material>
): Promise<{ file: string; seconds: number }> {
  const at = (name: string) => path.join(dir, name);
  await writeFile(at("degrade.png"), gradient());
  await writeFile(at("cierre.png"), await endCard());

  const parts: string[] = [];
  let total = 0;
  let next = prepare(0);
  for (const [index, scene] of scenes.entries()) {
    const { clip, audio, timing } = await next;
    if (index + 1 < scenes.length) {
      next = prepare(index + 1);
      // Si falla mientras se codifica esta escena, el error se ve en el próximo `await`.
      next.catch(() => {});
    }
    const frames = Math.ceil((timing.end + GAP) * FPS);
    const groups = timeGroups(groupWords(splitWords(scene.text, scene.highlight)), timing.starts, frames / FPS);

    const images: Array<{ file: string; from?: number; to?: number }> = [{ file: at("degrade.png") }];
    if (scene.cardTitle) {
      images.push({ file: at(`cartel-${index}.png`) });
      await writeFile(at(`cartel-${index}.png`), card(scene.cardTitle, scene.cardSubtitle));
    }
    for (const [g, group] of groups.entries()) {
      images.push({ file: at(`texto-${index}-${g}.png`), from: group.from, to: group.to });
      await writeFile(at(`texto-${index}-${g}.png`), caption(group.words));
    }

    const filters = [`[0:v]fps=${FPS},scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1[v0]`];
    images.forEach(({ from, to }, i) => {
      const when = from === undefined || to === undefined ? "" : `:enable='gte(t,${from.toFixed(3)})*lt(t,${to.toFixed(3)})'`;
      filters.push(`[v${i}][${i + 1}:v]overlay=0:0${when}[v${i + 1}]`);
    });
    filters.push(exactAudio(images.length + 1, frames));
    const part = `escena-${index}`;
    await ffmpeg([
      // La toma se repite si es corta; sin `-t` la entrada no termina nunca.
      ...["-stream_loop", "-1", "-t", String(frames / FPS), "-i", clip],
      ...images.flatMap((image) => ["-i", image.file]),
      ...(audio ? ["-i", audio] : SILENCE),
      ...["-filter_complex", filters.join(";")],
      ...outputs(`[v${images.length}]`, "[a]", frames, at(part)),
    ]);
    parts.push(part);
    total += frames / FPS;
  }

  const endFrames = END_SECONDS * FPS;
  await ffmpeg([
    ...["-loop", "1", "-framerate", String(FPS), "-t", String(END_SECONDS), "-i", at("cierre.png"), ...SILENCE],
    ...["-filter_complex", `[0:v]setsar=1[v];${exactAudio(1, endFrames)}`],
    ...outputs("[v]", "[a]", endFrames, at("final")),
  ]);
  parts.push("final");

  const file = at("video.mp4");
  for (const type of ["mp4", "wav"]) await writeFile(at(`${type}.txt`), parts.map((p) => `file '${p}.${type}'`).join("\n"));
  await ffmpeg([
    ...["-f", "concat", "-i", at("mp4.txt"), "-f", "concat", "-i", at("wav.txt")],
    ...["-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", file],
  ]);
  return { file, seconds: total + END_SECONDS };
}
