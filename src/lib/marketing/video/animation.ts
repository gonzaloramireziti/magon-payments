import { lookLabel, type Idea } from "@/lib/marketing/rules";

/**
 * Lo que corre dentro de la máquina: Claude dibuja, el motor arma el video, se agrega el cierre de
 * Magon y se sube. Si algo falla queda el motivo en fallo.txt, que lee el panel.
 */
export const RUN_SCRIPT = `#!/usr/bin/env bash
set -o pipefail
base="$PWD"
subir="$UPLOAD_URL"
unset UPLOAD_URL
fallo() { echo "$1" > "$base/fallo.tmp"; mv "$base/fallo.tmp" "$base/fallo.txt"; exit 1; }
export PATH="$PATH:$base/herramientas/node_modules/.bin"
export CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 BASH_DEFAULT_TIMEOUT_MS=600000 BASH_MAX_TIMEOUT_MS=1200000

cd motor || fallo claude
# La clave verdadera la agrega la red al salir.
ANTHROPIC_API_KEY=la-agrega-la-red timeout 75m claude -p --model "$MODEL" --max-budget-usd "$BUDGET_USD" \\
  --tools "Bash,Read,Edit,Write,Glob,Grep" --allowedTools "Bash,Read,Edit,Write,Glob,Grep" \\
  --output-format json < "$base/pedido.md" > "$base/claude.json" 2> "$base/claude.log"

# Aunque Claude se corte por tiempo o por gasto, si ya había una versión completa se usa esa.
[ -f proyectos/video/completo.txt ] || fallo claude
unset CODEART_FORMATO
node motor/render.mjs proyectos/video --fps 30 --salida final.mp4 --sobrescribir > "$base/render.log" 2>&1 || fallo render
ffmpeg -y -loglevel error -i salida/video/final.mp4 -loop 1 -framerate 30 -t 2 -i "$base/cierre.png" \\
  -f lavfi -t 2 -i anullsrc=r=48000:cl=stereo -filter_complex \\
  "[0:v]fps=30,scale=1080:1920,setsar=1,format=yuv420p[v0];[1:v]scale=1080:1920,setsar=1,format=yuv420p[v1];[0:a]aresample=48000,aformat=channel_layouts=stereo[a0];[v0][a0][v1][2:a]concat=n=2:v=1:a=1[v][a]" \\
  -map "[v]" -map "[a]" -c:v libx264 -preset medium -crf 20 -maxrate 8M -bufsize 16M -c:a aac -b:a 160k -movflags +faststart "$base/video.mp4" \\
  >> "$base/render.log" 2>&1 || fallo render
curl -fsS --retry 5 --retry-all-errors -X PUT -H "content-type: video/mp4" --data-binary @"$base/video.mp4" "$subir" >> "$base/render.log" 2>&1 || fallo subida
`;

/** Pedido para Claude dentro de la máquina. */
export function brief(idea: Idea, look: string): string {
  const scenes = idea.scenes.map((s, i) => {
    const card = [s.cardTitle, s.cardSubtitle].filter(Boolean).join(" · ");
    return `${i + 1}. «${s.text}»${s.footage ? `\n   Idea de imagen: ${s.footage}` : ""}${card ? `\n   Dato para mostrar en letras: ${card}` : ""}`;
  });
  return `Haz el video vertical animado de este guion con el motor de esta carpeta. El proyecto ya existe: proyectos/video.

Título: ${idea.title}
Estilo: ${lookLabel(look)}, en estilos/${look}/

Guion, una frase por escena:
${scenes.join("\n")}

Trabajas solo, en un servidor: nadie va a contestar preguntas ni a aprobar pasos. Donde las guías digan que esperes al creador, decide tú y sigue. El guion, la voz (voz/voz.wav) y el segundo de cada palabra (voz/tiempos.json) ya están hechos y aprobados: no los cambies y no ejecutes motor/voz.mjs. No hay internet, así que no instales nada, y no uses 3D.

Cómo trabajar:
1. Lee estilos/${look}/estilo.md y el código de su proyecto de muestra, guia/dibujar.md, y de METODO.md los pasos 4 a 6 y «Revisar en movimiento».
2. Escribe un plan breve en proyectos/video/plan.md.
3. Dibuja primero una versión completa y sencilla de todo el video, de la primera frase a la última, con sus planos en proyectos/video/video/planos/. Comprueba que se arma con: node motor/render.mjs proyectos/video --borrador
4. En cuanto el borrador salga entero, crea proyectos/video/completo.txt. A partir de ahí el video siempre tiene que poder armarse: si el tiempo o el presupuesto se acaban, se publica lo que haya.
5. Mejora escena por escena, empezando por la primera, mirando las hojas de imágenes del motor (motor/revisar.mjs y motor/ver.mjs) y corrigiendo lo que se vea mal: textos cortados o encimados, imágenes que no muestran lo que dice la voz, momentos quietos.
6. Agrega efectos de sonido suaves con sonidos.js y motor/sonido.mjs.
7. Pasa node motor/comprobar/todo.mjs proyectos/video sobre un borrador completo, arregla lo que dé ✗ y termina.

El presupuesto es limitado: mira las hojas en lugar de muchos fotogramas sueltos y no leas otros estilos. No hagas el render final, la miniatura ni las descripciones: se hacen después. Tampoco un cierre con marca o un pedido de seguir la cuenta: se agrega el de la empresa.

El público es de Argentina. Los textos en pantalla van en español, con los datos tal como están en el guion, sin agregar cifras ni afirmaciones. No dibujes logos de marcas ni personas reales reconocibles.
`;
}
