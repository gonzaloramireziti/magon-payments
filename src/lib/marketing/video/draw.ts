// Gráfica de Magon sobre el video: degradé, subtítulos, carteles y cierre.
import path from "node:path";
import { createCanvas, GlobalFonts, loadImage, type Canvas } from "@napi-rs/canvas";
import { INTER_SEMIBOLD_TTF_BASE64 } from "@/lib/billing/interFonts";
import type { Word } from "@/lib/marketing/video/captions";
import type { Clip } from "@/lib/marketing/video/stock";

export const W = 1080;
export const H = 1920;
const BRAND = "#6a42dd";
const INK = "#16121f";
const FONT = "MagonInter";

// La misma Inter que las facturas.
GlobalFonts.register(Buffer.from(INTER_SEMIBOLD_TTF_BASE64, "base64"), FONT);

const png = (canvas: Canvas) => canvas.toBuffer("image/png");
const font = (size: number) => `${size}px ${FONT}`;

export function gradient() {
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  const g = ctx.createLinearGradient(0, H * 0.52, 0, H);
  g.addColorStop(0, "rgba(70,38,165,0)");
  g.addColorStop(0.5, "rgba(80,46,185,0.55)");
  g.addColorStop(1, "rgba(90,52,205,0.95)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  return png(canvas);
}

/** Subtítulo de un grupo de palabras, centrado y en hasta tres líneas. */
export function caption(words: Word[]) {
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  const size = 76;
  const lineHeight = 112;
  const maxWidth = W - 160;
  ctx.font = font(size);
  ctx.textBaseline = "middle";
  const space = ctx.measureText(" ").width + 4;
  const lines: Array<Array<Word & { wide: number }>> = [[]];
  let width = 0;
  for (const w of words) {
    const wide = ctx.measureText(w.word).width;
    if (lines.at(-1)!.length && width + space + wide > maxWidth) {
      lines.push([]);
      width = 0;
    }
    width += (lines.at(-1)!.length ? space : 0) + wide;
    lines.at(-1)!.push({ ...w, wide });
  }
  lines.forEach((line, row) => {
    const total = line.reduce((n, w) => n + w.wide, 0) + space * (line.length - 1);
    const y = 1370 + row * lineHeight;
    let x = (W - total) / 2;
    // Primero las cajas: una sola aunque la frase resaltada tenga varias palabras.
    let boxX = x;
    for (let i = 0; i < line.length; i++) {
      if (line[i].on && !line[i - 1]?.on) {
        let end = boxX + line[i].wide;
        for (let k = i + 1; line[k]?.on; k++) end += space + line[k].wide;
        ctx.fillStyle = BRAND;
        ctx.beginPath();
        ctx.roundRect(boxX - 16, y - 50, end - boxX + 32, 100, 16);
        ctx.fill();
      }
      boxX += line[i].wide + space;
    }
    for (const w of line) {
      ctx.shadowColor = w.on ? "transparent" : "rgba(0,0,0,0.55)";
      ctx.shadowBlur = w.on ? 0 : 14;
      ctx.shadowOffsetY = w.on ? 0 : 3;
      ctx.fillStyle = "#ffffff";
      ctx.fillText(w.word, x, y);
      x += w.wide + space;
    }
    ctx.shadowColor = "transparent";
  });
  return png(canvas);
}

export function card(title: string, subtitle: string) {
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  const fit = (value: string, size: number) => {
    ctx.font = font(size);
    while (ctx.measureText(value).width > W - 260 && size > 28) ctx.font = font(--size);
    return { size, width: ctx.measureText(value).width };
  };
  const top = fit(title, 58);
  const low = subtitle ? fit(subtitle, 36) : { size: 0, width: 0 };
  const width = Math.max(top.width, low.width) + 84;
  const height = subtitle ? 164 : 112;
  const x = 80;
  const y = 270;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, 20);
  ctx.clip();
  ctx.fillStyle = "rgba(255,255,255,0.96)";
  ctx.fillRect(x, y, width, height);
  ctx.fillStyle = BRAND;
  ctx.fillRect(x, y, 14, height);
  ctx.restore();
  ctx.textBaseline = "middle";
  ctx.fillStyle = INK;
  ctx.font = font(top.size);
  ctx.fillText(title, x + 46, y + 57);
  if (subtitle) {
    ctx.fillStyle = BRAND;
    ctx.font = font(low.size);
    ctx.fillText(subtitle, x + 46, y + 120);
  }
  return png(canvas);
}

export async function endCard() {
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);
  const logo = await loadImage(path.join(process.cwd(), "public", "brand", "magon-logo.png"));
  const size = 190;
  ctx.font = font(120);
  ctx.textBaseline = "middle";
  const name = "Magon";
  const total = size + 36 + ctx.measureText(name).width;
  const x = (W - total) / 2;
  ctx.save();
  ctx.beginPath();
  ctx.arc(x + size / 2, 910, size / 2, 0, Math.PI * 2);
  ctx.clip();
  ctx.drawImage(logo, x, 910 - size / 2, size, size);
  ctx.restore();
  ctx.fillStyle = INK;
  ctx.fillText(name, x + size + 36, 912);
  ctx.textAlign = "center";
  ctx.fillStyle = "#77717f";
  ctx.font = font(42);
  ctx.fillText("magonsoftware.com", W / 2, 1080);
  return png(canvas);
}

/** Tira numerada con las opciones de una escena, recortadas como se van a ver en el video. */
export async function optionSheet(clips: Clip[]): Promise<{ image: Buffer; shown: Clip[] }> {
  const w = 252;
  const h = 448;
  const loaded = await Promise.all(
    clips.map(async (clip) => {
      try {
        const response = await fetch(clip.thumbnail, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
        if (!response.ok) return null;
        return { clip, image: await loadImage(Buffer.from(await response.arrayBuffer())) };
      } catch {
        return null; // sin miniatura no se puede elegir mirándola
      }
    })
  );
  const ready = loaded.filter((item) => item !== null);
  const canvas = createCanvas(Math.max(1, ready.length) * w, h);
  const ctx = canvas.getContext("2d");
  ready.forEach(({ image }, i) => {
    const scale = Math.max(w / image.width, h / image.height);
    const cropW = w / scale;
    const cropH = h / scale;
    ctx.drawImage(image, (image.width - cropW) / 2, (image.height - cropH) / 2, cropW, cropH, i * w, 0, w - 6, h);
    ctx.fillStyle = "#000000";
    ctx.fillRect(i * w, 0, 54, 54);
    ctx.fillStyle = "#ffffff";
    ctx.font = font(36);
    ctx.textBaseline = "middle";
    ctx.fillText(String(i + 1), i * w + 16, 28);
  });
  return { image: canvas.toBuffer("image/jpeg"), shown: ready.map((item) => item.clip) };
}
