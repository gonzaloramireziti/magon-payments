import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { APIError, Sandbox, type NetworkPolicy } from "@vercel/sandbox";
import type { Actor } from "@/lib/admin/access";
import { anthropicKeyFor } from "@/lib/integrations/service";
import { marketingSetup } from "@/lib/marketing/media";
import { record } from "@/lib/marketing/produce";
import { ANIMATED_LOOKS, ANIMATION_BUDGET_USD, MarketingError, type Idea } from "@/lib/marketing/rules";
import {
  animationOf,
  animationUploadUrl,
  checkCaption,
  claimAnimation,
  collectAnimation,
  dropAnimation,
  engineUrl,
  listAnimating,
  producible,
  type AnimationRun,
} from "@/lib/marketing/service";
import { brief, RUN_SCRIPT } from "@/lib/marketing/video/animation";
import { endCard } from "@/lib/marketing/video/draw";
import { joinVoices, voiceFiles } from "@/lib/marketing/video/voicetrack";

/**
 * Videos animados: Claude programa los dibujos dentro de una máquina temporal de Vercel, que al
 * terminar sube el video a Supabase. La clave de Anthropic nunca entra en la máquina: la agrega la
 * red al salir, y desde ahí solo se llega a Anthropic y a Supabase.
 */

const MODEL = "claude-opus-5-6";
const CREDITS = "Animación creada con inteligencia artificial.";
/** Preparación, hasta 75 minutos de Claude y el armado final. */
const MACHINE_MS = 110 * 60_000;
/** Lo que puede tardar en aparecer la máquina: antes se graba la voz. */
const LAUNCH_MS = 10 * 60_000;
const PROJECT = "motor/proyectos/video";

const machineName = ({ run }: AnimationRun) => `magon-video-${run}`;

async function findMachine(run: AnimationRun): Promise<Sandbox | null> {
  try {
    return await Sandbox.get({ name: machineName(run) });
  } catch (error) {
    if (error instanceof APIError && error.response.status === 404) return null;
    throw error;
  }
}

async function stopMachine(run: AnimationRun): Promise<void> {
  try {
    await (await findMachine(run))?.stop();
  } catch (error) {
    // Se apaga sola al vencer su tiempo.
    console.error("[marketing/animation] apagar", error);
  }
}

/** Reserva la idea y devuelve `launch`, que prepara la máquina después de responder. */
export async function startAnimation(actor: Actor, id: unknown, look: unknown): Promise<{ idea: Idea; launch: () => Promise<void> }> {
  if (!ANIMATED_LOOKS.some((l) => l.value === look)) throw new MarketingError("INVALID_LOOK", 400, "Estilo de animación inválido");
  if (!actor.userId) throw new MarketingError("NEEDS_USER", 403, "Entrá con tu usuario: la animación usa tu API key de Anthropic.");
  if (!marketingSetup().animated) throw new MarketingError("VOICE_NOT_CONFIGURED", 503, "Faltan ELEVENLABS_API_KEY y ELEVENLABS_VOICE_ID en el servidor");
  const { idea } = await producible(id);
  checkCaption({ ...idea, credits: CREDITS });
  const [apiKey, engine] = await Promise.all([anthropicKeyFor(actor.userId), engineUrl()]);
  const claimed = await claimAnimation(idea.id, look as string);
  return { idea: claimed.idea, launch: () => launch(claimed.idea, claimed.run, look as string, apiKey, engine) };
}

function lockedNetwork(apiKey: string, uploadUrl: string): NetworkPolicy {
  return {
    allow: {
      "api.anthropic.com": [{ match: { path: { startsWith: "/v1/messages" } }, transform: [{ headers: { "x-api-key": apiKey } }] }],
      [new URL(uploadUrl).hostname]: [],
    },
  };
}

async function must(machine: Sandbox, step: string, params: { cmd: string; args: string[]; cwd?: string; sudo?: boolean; env?: Record<string, string> }) {
  const result = await machine.runCommand({ ...params, timeoutMs: 6 * 60_000 });
  if (result.exitCode !== 0) throw new Error(`${step}: ${(await result.stderr()).trim().slice(-800)}`);
}

async function launch(idea: Idea, run: AnimationRun, look: string, apiKey: string, engine: string): Promise<void> {
  const dir = await mkdtemp(path.join(tmpdir(), "magon-animado-"));
  try {
    const voices = [];
    for (const index of idea.scenes.keys()) {
      const { audio, timing } = await record(dir, idea.scenes, index);
      if (!audio) throw new Error("La voz no está configurada");
      voices.push({ audio, timing });
    }
    const [voice, card, uploadUrl] = await Promise.all([joinVoices(dir, voices).then((f) => readFile(f)), endCard(), animationUploadUrl(run)]);
    const { guion, tiempos } = voiceFiles(idea.title, idea.scenes, voices.map((v) => v.timing));

    // Si se canceló mientras se grababa la voz, no se abre la máquina.
    if ((await animationOf(idea.id)).run?.run !== run.run) return;
    const machine = await Sandbox.create({ name: machineName(run), resources: { vcpus: 4 }, timeout: MACHINE_MS, persistent: false });
    await Promise.all([
      must(machine, "ffmpeg", { cmd: "sh", args: ["-c", "command -v ffprobe || (apt-get update -q && apt-get install -y -q --no-install-recommends ffmpeg)"], sudo: true }),
      must(machine, "Claude Code", { cmd: "sh", args: ["-c", "command -v claude || npm install --silent --prefix herramientas @anthropic-ai/claude-code"] }),
      must(machine, "motor", {
        cmd: "bash",
        args: ["-c", 'set -eo pipefail; mkdir -p motor; curl -fsSL "$ENGINE_URL" | tar xz -C motor; cd motor; npm ci --no-audit --no-fund'],
        env: { ENGINE_URL: engine },
      }),
    ]);
    await machine.writeFiles([
      { path: `${PROJECT}/guion.json`, content: JSON.stringify(guion, null, 2) },
      { path: `${PROJECT}/voz/tiempos.json`, content: JSON.stringify(tiempos, null, 2) },
      { path: `${PROJECT}/voz/voz.wav`, content: voice },
      { path: "cierre.png", content: Buffer.from(card) },
      { path: "pedido.md", content: brief(idea, look) },
      { path: "animar.sh", content: RUN_SCRIPT },
    ]);
    // De acá en más trabaja Claude: se cierra la red.
    await machine.update({ networkPolicy: lockedNetwork(apiKey, uploadUrl) });
    await machine.runCommand({
      cmd: "bash",
      args: ["animar.sh"],
      detached: true,
      env: { UPLOAD_URL: uploadUrl, MODEL, BUDGET_USD: String(ANIMATION_BUDGET_USD) },
    });
    // Se canceló durante la preparación.
    if ((await animationOf(idea.id)).run?.run !== run.run) await stopMachine(run);
  } catch (error) {
    console.error("[marketing/animation] preparar", error);
    const message = error instanceof MarketingError ? error.message : "No se pudo preparar la animación. Probá de nuevo.";
    await dropAnimation(run, message).catch((e) => console.error("[marketing/animation]", e));
    await stopMachine(run);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Por qué terminó sin video, con lo que haya dicho Claude (por ejemplo, que falta saldo). */
async function failure(machine: Sandbox, reason: string): Promise<string> {
  const raw = (await machine.readFileToBuffer({ path: "claude.json" }).catch(() => null))?.toString("utf8");
  let detail = "";
  try {
    detail = String((JSON.parse(raw ?? "{}") as { result?: string }).result ?? "").trim().slice(0, 200);
  } catch {
    /* salida cortada */
  }
  console.error("[marketing/animation] sin video", reason, detail);
  if (reason === "claude") return `Claude no llegó a terminar la animación${detail ? `: ${detail}` : "."}`;
  return "Claude terminó los dibujos, pero no se pudo armar el video. Probá de nuevo.";
}

/** Avanza la animación en curso; null si la idea no tiene ninguna. */
export async function advanceAnimation(id: unknown, now = Date.now()): Promise<Idea | null> {
  const { idea, run } = await animationOf(id);
  if (!run) return null;
  const done = await collectAnimation(run, CREDITS);
  if (done) {
    await stopMachine(run);
    return done;
  }
  const age = now - run.startedAt;
  const machine = await findMachine(run);
  if (!machine) return age > LAUNCH_MS ? dropAnimation(run, "La animación no llegó a empezar. Probá de nuevo.") : idea;
  if (machine.status !== "running" && machine.status !== "pending") {
    return dropAnimation(run, "Se acabó el tiempo antes de terminar la animación. Probá con un guion más corto u otro estilo.");
  }
  const reason = machine.status === "running" ? (await machine.readFileToBuffer({ path: "fallo.txt" }))?.toString("utf8").trim() : "";
  if (!reason) return idea;
  const message = await failure(machine, reason);
  await stopMachine(run);
  return dropAnimation(run, message);
}

export async function cancelAnimation(id: unknown): Promise<Idea> {
  const { idea, run } = await animationOf(id);
  if (!run) return idea;
  const cancelled = await dropAnimation(run, null);
  await stopMachine(run);
  return cancelled;
}

/** Lo llama el cron: junta los videos terminados aunque nadie tenga el panel abierto. */
export async function runAnimations(): Promise<{ checked: number }> {
  const ids = await listAnimating();
  await Promise.all(ids.map((id) => advanceAnimation(id).catch((error) => console.error("[marketing/animation]", error))));
  return { checked: ids.length };
}
