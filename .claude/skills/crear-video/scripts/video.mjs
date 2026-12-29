// Comandos de la skill crear-video. Uso: node video.mjs <comando> <id>. El video se arma en el panel.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ffmpegPath from "ffmpeg-static";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = path.resolve(SKILL, "../../..");
const FRAMES = 10;
// Supabase acepta hasta 50 MB por archivo; se deja margen.
const MAX_BYTES = 48 * 1024 * 1024;

if (existsSync(path.join(SKILL, ".env"))) process.loadEnvFile(path.join(SKILL, ".env"));

const [command, id, file] = process.argv.slice(2);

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
const content = ({ title, scenes, caption, hashtags, facts }) => ({ title, scenes, caption, hashtags, facts });

async function panel(method, { route = "", body } = {}) {
  const response = await fetch(`${env("MAGON_PANEL_URL").replace(/\/$/, "")}/api/admin/marketing${route}`, {
    method,
    headers: { "x-admin-key": env("MAGON_ADMIN_KEY"), "content-type": "application/json" },
    body: body && JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) throw new Error(`El panel respondió ${response.status}: ${data.error ?? "sin detalle"}`);
  return data;
}

function ffmpeg(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, ["-y", "-hide_banner", ...args], { stdio: ["ignore", "ignore", "pipe"] });
    let log = "";
    child.stderr.on("data", (chunk) => (log += chunk));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(log) : reject(new Error(`ffmpeg falló: ${log.trim().slice(-800)}`))));
  });
}

async function duration(video) {
  const log = await ffmpeg(["-i", video, "-c", "copy", "-f", "null", "-"]);
  const [, h, m, s] = /Duration: (\d+):(\d+):([\d.]+)/.exec(log);
  return Number(h) * 3600 + Number(m) * 60 + Number(s);
}

/** Los finales de CODE ART pueden pasar el máximo: se comprimen lo justo. Devuelve el archivo a subir. */
async function fit(video) {
  if (statSync(video).size <= MAX_BYTES) return video;
  const seconds = await duration(video);
  const kbps = Math.min(12000, Math.floor((40 * 1024 * 8) / seconds) - 192);
  const small = path.join(dirOf(id), "para-subir.mp4");
  mkdirSync(path.dirname(small), { recursive: true });
  console.log("Pesa más de lo que se puede subir: comprimiendo…");
  await ffmpeg([
    "-i", video, "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p",
    "-b:v", `${kbps}k`, "-maxrate", `${Math.round(kbps * 1.2)}k`, "-bufsize", `${kbps * 2}k`,
    "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", small,
  ]);
  if (statSync(small).size > MAX_BYTES) throw new Error("El video es demasiado largo para subirlo.");
  return small;
}

const commands = {
  async lista() {
    const { ideas } = await panel("GET", { route: "?status=selected" });
    if (!ideas.length) console.log("No hay ideas para producir.");
    for (const idea of ideas.reverse()) console.log(`${idea.id}  ${idea.title}`);
  },
  async bajar() {
    const dir = dirOf(id);
    const { idea } = await panel("GET", { route: `?id=${id}` });
    mkdirSync(dir, { recursive: true });
    writeJson(path.join(dir, "idea.json"), content(idea));
    console.log(`${path.join(dir, "idea.json")} (estado: ${idea.status})`);
  },
  async guardar() {
    const script = path.join(dirOf(id), "idea.json");
    if (!existsSync(script)) throw new Error("Primero bajá la idea: video.mjs bajar <id>");
    const { idea } = await panel("PATCH", { body: { id, ...content(readJson(script)) } });
    writeJson(script, content(idea));
    console.log("Guion guardado en el panel.");
  },
  async crear() {
    if (!id) throw new Error("Falta el archivo JSON de la idea");
    const { idea } = await panel("POST", { body: { action: "create", ...content(readJson(id)) } });
    console.log(`${idea.id}  ${idea.title}`);
  },
  // Video hecho aparte (CODE ART): va directo a Supabase y queda en «Listos».
  async subir() {
    dirOf(id);
    if (!file || !existsSync(file)) throw new Error("Falta el video: video.mjs subir <id> <archivo.mp4>");
    const video = await fit(file);
    const { path: destination, url } = await panel("POST", { body: { action: "uploadUrl", id } });
    const response = await fetch(url, { method: "PUT", headers: { "content-type": "video/mp4" }, body: readFileSync(video) });
    if (!response.ok) throw new Error(`No se pudo subir el video (${response.status}).`);
    const { idea } = await panel("POST", { body: { action: "attach", id, path: destination } });
    console.log(`«${idea.title}» está en Marketing → Listos para aprobarlo o programarlo.`);
  },
  async armar() {
    const dir = dirOf(id);
    console.log("Armando el video en el panel. Tarda uno o dos minutos.");
    const { idea } = await panel("POST", { route: "/render", body: { id } });
    const response = await fetch(idea.videoUrl);
    if (!response.ok) throw new Error(`No se pudo bajar el video: ${response.status}`);
    mkdirSync(dir, { recursive: true });
    const video = path.join(dir, "video.mp4");
    writeFileSync(video, Buffer.from(await response.arrayBuffer()));
    // Hoja de contactos: cuadros repartidos por todo el video, para revisarlo de un vistazo.
    const seconds = await duration(video);
    const sheet = path.join(dir, "hoja.jpg");
    await ffmpeg(["-i", video, "-vf", `fps=${FRAMES / seconds},scale=270:-2,tile=5x${FRAMES / 5}:padding=6:color=white`, "-frames:v", "1", "-q:v", "3", sheet]);
    console.log(`Listo (${seconds.toFixed(1)} s): ${video}\nRevisá ${sheet}. Está en Marketing → Listos para aprobarlo.`);
  },
};

try {
  if (!Object.hasOwn(commands, command ?? "")) throw new Error(`Comandos: ${Object.keys(commands).join(", ")}`);
  await commands[command]();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
