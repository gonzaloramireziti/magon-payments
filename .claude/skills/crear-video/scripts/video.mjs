// Comandos de la skill crear-video. Uso: node video.mjs <comando> <id> [opciones]
import { spawn } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { estimateTimes, groupWords, splitWords, timeGroups } from "./captions.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = path.resolve(SKILL, "../../..");
const FPS = 30;
const END_SECONDS = 2;
const GAP = 0.25;

if (existsSync(path.join(SKILL, ".env"))) process.loadEnvFile(path.join(SKILL, ".env"));

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: { escena: { type: "string" }, buscar: { type: "string" }, musica: { type: "string" } },
});
const [command, id] = positionals;

function env(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Falta ${name} en .claude/skills/crear-video/.env`);
  return value;
}

function dirOf(ideaId) {
  if (!/^[0-9a-f-]{36}$/i.test(ideaId ?? "")) throw new Error("Falta el id de la idea");
  return path.join(ROOT, "videos", ideaId);
}

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const writeJson = (file, data) => writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);

function loadIdea(dir) {
  const file = path.join(dir, "idea.json");
  if (!existsSync(file)) throw new Error("Primero bajá la idea: video.mjs bajar <id>");
  return readJson(file);
}

async function panel(method, { query = "", body } = {}) {
  const response = await fetch(`${env("MAGON_PANEL_URL").replace(/\/$/, "")}/api/admin/marketing${query}`, {
    method,
    headers: { "x-admin-key": env("MAGON_ADMIN_KEY"), "content-type": "application/json" },
    body: body && JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) throw new Error(`El panel respondió ${response.status}: ${data.error ?? "sin detalle"}`);
  return data;
}

async function ffmpeg(args) {
  const { default: binary } = await import("ffmpeg-static");
  await new Promise((resolve, reject) => {
    const child = spawn(binary, ["-y", "-hide_banner", "-loglevel", "error", ...args], { stdio: ["ignore", "ignore", "pipe"] });
    let log = "";
    child.stderr.on("data", (chunk) => (log += chunk));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg falló: ${log.trim().slice(-1500)}`))));
  });
}

/** Hoja de contactos con un cuadro por entrada, para revisar de un vistazo. */
async function contactSheet(shots, output) {
  const inputs = shots.flatMap(({ file, at }) => ["-ss", String(at), "-i", file]);
  const frames = shots.map((_, i) => `[${i}:v]scale=270:480:force_original_aspect_ratio=increase,crop=270:480,setsar=1,trim=end_frame=1,setpts=PTS-STARTPTS[f${i}]`);
  const columns = Math.min(5, shots.length);
  const layout = shots.map((_, i) => `${(i % columns) * 276}_${Math.floor(i / columns) * 486}`).join("|");
  const join = shots.length > 1 ? `;${shots.map((_, i) => `[f${i}]`).join("")}xstack=inputs=${shots.length}:layout=${layout}:fill=white[out]` : "";
  await ffmpeg([...inputs, "-filter_complex", frames.join(";") + join, "-map", shots.length > 1 ? "[out]" : "[f0]", "-frames:v", "1", "-q:v", "3", output]);
}

// ---------------------------------------------------------------- tomas

async function searchClip(query, used) {
  const url = new URL("https://api.pexels.com/v1/videos/search");
  url.search = new URLSearchParams({ query, orientation: "portrait", size: "medium", per_page: "30" }).toString();
  const response = await fetch(url, { headers: { authorization: env("PEXELS_API_KEY") } });
  if (!response.ok) throw new Error(`Pexels respondió ${response.status}`);
  const { videos } = await response.json();
  for (const video of videos ?? []) {
    if (used.has(video.id) || video.duration < 4) continue;
    const file = video.video_files
      .filter((f) => f.file_type === "video/mp4" && f.height > f.width && f.height >= 1280 && f.height <= 2200)
      .sort((a, b) => Math.abs(a.height - 1920) - Math.abs(b.height - 1920))[0];
    if (file) return { id: video.id, link: file.link, author: video.user?.name ?? "", page: video.url, query };
  }
  return null;
}

async function footage() {
  const dir = dirOf(id);
  const idea = loadIdea(dir);
  const clips = path.join(dir, "clips");
  mkdirSync(clips, { recursive: true });
  const listFile = path.join(dir, "tomas.json");
  // `used` recuerda también las descartadas, para que repetir una búsqueda traiga otra.
  const list = existsSync(listFile) ? readJson(listFile) : { scenes: {}, used: [] };
  const used = new Set(list.used);
  const only = options.escena ? Number(options.escena) : null;
  if (only !== null && !idea.scenes[only - 1]) throw new Error(`No hay escena ${options.escena}`);
  if (options.buscar && only === null) throw new Error("--buscar va junto con --escena");

  const missing = [];
  for (const [index, scene] of idea.scenes.entries()) {
    const n = index + 1;
    const file = path.join(clips, `${n}.mp4`);
    if (only !== null ? n !== only : existsSync(file)) continue;
    const query = options.buscar ?? scene.footage;
    const found = query ? await searchClip(query, used) : null;
    if (!found) {
      missing.push(`${n} («${query}»)`);
      continue;
    }
    const response = await fetch(found.link);
    if (!response.ok) throw new Error(`No se pudo bajar la toma ${n}: ${response.status}`);
    writeFileSync(file, Buffer.from(await response.arrayBuffer()));
    used.add(found.id);
    list.scenes[n] = { id: found.id, author: found.author, page: found.page, query: found.query };
    writeJson(listFile, { scenes: list.scenes, used: [...used] });
    console.log(`Escena ${n}: ${found.query} — ${found.author}`);
  }
  if (missing.length) throw new Error(`Sin resultados para la escena ${missing.join(", ")}. Probá con --escena y --buscar.`);
  await contactSheet(idea.scenes.map((_, i) => ({ file: path.join(clips, `${i + 1}.mp4`), at: 1 })), path.join(dir, "hoja.jpg"));
  console.log(`Revisá ${path.join(dir, "hoja.jpg")}`);
}

// ---------------------------------------------------------------- voz

async function voice(scenes, index, file) {
  const { text } = scenes[index];
  const cache = `${file}.json`;
  if (existsSync(file) && existsSync(cache)) {
    const saved = readJson(cache);
    if (saved.text === text && saved.voice === process.env.ELEVENLABS_VOICE_ID) return saved;
  }
  const response = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(env("ELEVENLABS_VOICE_ID"))}/with-timestamps`, {
    method: "POST",
    headers: { "xi-api-key": env("ELEVENLABS_API_KEY"), "content-type": "application/json" },
    // El texto vecino mantiene la entonación entre escenas.
    body: JSON.stringify({ text, model_id: "eleven_multilingual_v2", previous_text: scenes[index - 1]?.text, next_text: scenes[index + 1]?.text }),
  });
  if (!response.ok) throw new Error(`ElevenLabs respondió ${response.status}: ${(await response.text()).slice(0, 300)}`);
  const data = await response.json();
  const alignment = data.alignment;
  if (!alignment?.characters?.length) throw new Error("ElevenLabs no devolvió los tiempos de la voz");
  writeFileSync(file, Buffer.from(data.audio_base64, "base64"));
  // Los tiempos vienen por carácter; se pasan a posiciones del texto (un emoji ocupa dos).
  const starts = [];
  alignment.characters.forEach((c, i) => {
    for (let k = 0; k < c.length; k++) starts.push(alignment.character_start_times_seconds[i]);
  });
  const result = { text, voice: process.env.ELEVENLABS_VOICE_ID, starts, end: alignment.character_end_times_seconds.at(-1) };
  writeJson(cache, result);
  return result;
}

// ---------------------------------------------------------------- armado

const format = ["-pix_fmt", "yuv420p", "-r", String(FPS), "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2"];
// Las partes se vuelven a comprimir al unirlas: rápido y con calidad de sobra.
const draft = ["-c:v", "libx264", "-preset", "ultrafast", "-crf", "14", ...format];
const encode = ["-c:v", "libx264", "-preset", "medium", "-crf", "20", ...format];

async function render() {
  const dir = dirOf(id);
  const idea = loadIdea(dir);
  const draw = await import("./draw.mjs");
  draw.setup(ROOT);
  const work = path.join(dir, "partes");
  mkdirSync(work, { recursive: true });
  const at = (name) => path.join(work, name);
  const missing = idea.scenes.map((_, i) => i + 1).filter((n) => !existsSync(path.join(dir, "clips", `${n}.mp4`)));
  if (missing.length) throw new Error(`Falta la toma de la escena ${missing.join(", ")}`);
  const withVoice = Boolean(process.env.ELEVENLABS_API_KEY?.trim());
  if (!withVoice) console.log("Sin ELEVENLABS_API_KEY: el video sale sin voz.");

  writeFileSync(at("degrade.png"), draw.gradient());
  writeFileSync(at("cierre.png"), await draw.endCard(ROOT));

  const parts = [];
  const shots = [];
  let total = 0;
  for (const [index, scene] of idea.scenes.entries()) {
    const n = index + 1;
    const audio = at(`voz-${n}.mp3`);
    const timing = withVoice ? await voice(idea.scenes, index, audio) : estimateTimes(scene.text);
    // Cuadros enteros: así las escenas no se corren respecto de la voz.
    const frames = Math.ceil((timing.end + GAP) * FPS);
    const seconds = frames / FPS;
    const groups = timeGroups(groupWords(splitWords(scene.text, scene.highlight)), timing.starts, seconds);

    const images = [{ file: at("degrade.png") }];
    if (scene.cardTitle) {
      writeFileSync(at(`cartel-${n}.png`), draw.card(scene.cardTitle, scene.cardSubtitle));
      images.push({ file: at(`cartel-${n}.png`) });
    }
    groups.forEach((group, g) => {
      const file = at(`texto-${n}-${g}.png`);
      writeFileSync(file, draw.caption(group.words));
      images.push({ file, from: group.from, to: group.to });
    });

    const inputs = ["-stream_loop", "-1", "-i", path.join(dir, "clips", `${n}.mp4`), ...images.flatMap((i) => ["-i", i.file])];
    inputs.push(...(withVoice ? ["-i", audio] : ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"]));
    const filters = [`[0:v]fps=${FPS},scale=${draw.W}:${draw.H}:force_original_aspect_ratio=increase,crop=${draw.W}:${draw.H},setsar=1[v0]`];
    images.forEach((image, i) => {
      const when = image.to === undefined ? "" : `:enable='gte(t,${image.from.toFixed(3)})*lt(t,${image.to.toFixed(3)})'`;
      filters.push(`[v${i}][${i + 1}:v]overlay=0:0${when}[v${i + 1}]`);
    });
    filters.push(`[${images.length + 1}:a]aresample=48000,apad[a]`);
    const part = at(`escena-${n}.mp4`);
    await ffmpeg([...inputs, "-filter_complex", filters.join(";"), "-map", `[v${images.length}]`, "-map", "[a]", "-frames:v", String(frames), "-t", String(seconds), ...draft, part]);
    parts.push(part);
    shots.push(total + Math.min(seconds - 0.1, (groups[0].from + groups[0].to) / 2));
    total += seconds;
    console.log(`Escena ${n} de ${idea.scenes.length}: ${seconds.toFixed(1)} s`);
  }

  const end = at("cierre.mp4");
  await ffmpeg(["-loop", "1", "-framerate", String(FPS), "-i", at("cierre.png"), "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-vf", "setsar=1", "-t", String(END_SECONDS), ...draft, end]);
  parts.push(end);
  shots.push(total + END_SECONDS / 2);
  total += END_SECONDS;

  const output = path.join(dir, "video.mp4");
  const joined = `${parts.map((_, i) => `[${i}:v][${i}:a]`).join("")}concat=n=${parts.length}:v=1:a=1[v][voz]`;
  const music = options.musica ? path.resolve(options.musica) : null;
  if (music && !existsSync(music)) throw new Error(`No encontré ${music}`);
  const mix = music
    ? `;[${parts.length}:a]aresample=48000,volume=0.12,afade=t=out:st=${(total - 1.5).toFixed(2)}:d=1.5[m];[voz][m]amix=inputs=2:duration=first:normalize=0[a]`
    : "";
  await ffmpeg([
    ...parts.flatMap((p) => ["-i", p]),
    ...(music ? ["-stream_loop", "-1", "-i", music] : []),
    "-filter_complex", joined + mix, "-map", "[v]", "-map", music ? "[a]" : "[voz]",
    ...encode, "-maxrate", "12M", "-bufsize", "24M", "-movflags", "+faststart", output,
  ]);
  await contactSheet(shots.map((s) => ({ file: output, at: s.toFixed(2) })), path.join(dir, "hoja.jpg"));
  rmSync(path.join(dir, "subido.json"), { force: true });
  console.log(`Listo: ${output} (${total.toFixed(1)} s, ${(statSync(output).size / 1e6).toFixed(1)} MB). Revisá ${path.join(dir, "hoja.jpg")}`);
}

// ---------------------------------------------------------------- panel

function creditsOf(dir, scenes) {
  const file = path.join(dir, "tomas.json");
  if (!existsSync(file)) return "";
  const list = readJson(file).scenes;
  const authors = [...new Set(scenes.map((_, i) => list[i + 1]?.author).filter(Boolean))];
  return authors.length ? `Tomas: ${authors.join(", ")} (Pexels)` : "";
}

const content = ({ title, scenes, caption, hashtags, facts }) => ({ title, scenes, caption, hashtags, facts });

const commands = {
  async lista() {
    const { ideas } = await panel("GET", { query: "?status=selected" });
    if (!ideas.length) console.log("No hay ideas para producir.");
    for (const idea of ideas.reverse()) console.log(`${idea.id}  ${idea.title}`);
  },
  async bajar() {
    const dir = dirOf(id);
    const { idea } = await panel("GET", { query: `?id=${id}` });
    mkdirSync(dir, { recursive: true });
    writeJson(path.join(dir, "idea.json"), content(idea));
    console.log(`${path.join(dir, "idea.json")} (estado: ${idea.status})`);
  },
  async guardar() {
    const dir = dirOf(id);
    const { idea } = await panel("PATCH", { body: { id, ...content(loadIdea(dir)) } });
    writeJson(path.join(dir, "idea.json"), content(idea));
    console.log("Guion guardado en el panel.");
  },
  async crear() {
    if (!id) throw new Error("Falta el archivo JSON de la idea");
    const { idea } = await panel("POST", { body: { action: "create", ...content(readJson(id)) } });
    console.log(`${idea.id}  ${idea.title}`);
  },
  tomas: footage,
  armar: render,
  async subir() {
    const dir = dirOf(id);
    const file = path.join(dir, "video.mp4");
    if (!existsSync(file)) throw new Error("Primero armá el video: video.mjs armar <id>");
    const idea = loadIdea(dir);
    const { upload } = await panel("POST", { body: { action: "upload", id } });
    const response = await fetch(upload.url, {
      method: "PUT",
      headers: { "content-type": "video/mp4", "content-length": String(statSync(file).size) },
      body: createReadStream(file),
      duplex: "half",
    });
    if (!response.ok) throw new Error(`No se pudo subir el video: ${response.status} ${(await response.text()).slice(0, 200)}`);
    await panel("POST", { body: { action: "attach", id, path: upload.path, credits: creditsOf(dir, idea.scenes) } });
    console.log("Subido. Queda en Marketing → Listos para aprobarlo.");
  },
};

try {
  if (!Object.hasOwn(commands, command ?? "")) throw new Error(`Comandos: ${Object.keys(commands).join(", ")}`);
  await commands[command]();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
