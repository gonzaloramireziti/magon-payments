---
name: crear-video
description: Arma los videos cortos de Marketing de Magon (reels verticales con voz, subtítulos, carteles y cierre con logo) a partir de las ideas elegidas en el panel, y los sube al panel para aprobarlos. Usar cuando pidan crear, armar, producir o rehacer un video, un reel o el contenido de Instagram de Magon, o generar ideas de videos.
---

# Crear video

Lleva una idea de «Para producir» a un video en «Listos». La publicación en Instagram la aprueba una persona desde el panel (Marketing → Listos → Aprobar y publicar): no publiques por otro medio.

Los comandos se corren desde la raíz del repo. `V` es `node .claude/skills/crear-video/scripts/video.mjs`.

## Preparación

La primera vez, `npm install --prefix .claude/skills/crear-video`. En `.claude/skills/crear-video/.env` van la URL del panel y su clave (ver `.env.example`); las de tomas y voz están en el servidor del panel (Vercel). Si falta una, pedile a la persona que la cargue ella; no la pidas por el chat.

## Pasos

1. **Elegir la idea.** `V lista` muestra las que están para producir. Si no hay ninguna, ofrecé escribir ideas nuevas (abajo). Con varias, hacé la que pidieron o la más vieja.
2. **Bajarla.** `V bajar <id>` crea `videos/<id>/idea.json`.
3. **Comprobar los datos.** Buscá en la web cada elemento de `facts` y cualquier otro hecho del guion, en una fuente confiable. Si algo es falso o no se puede confirmar, corregí el guion en `idea.json`, guardalo con `V guardar <id>` y contalo al final. No produzcas un video con un dato sin confirmar.
4. **Tomas.** `V tomas <id>` baja un clip por escena a `videos/<id>/clips/` y arma `hoja.jpg` con un cuadro de cada uno. Mirá la hoja: cada toma tiene que corresponder a lo que se dice, sin marcas ajenas, texto ni marcas de agua. Las horizontales se recortan al centro: fijate que lo importante no quede afuera. Para cambiar una, `V tomas <id> --escena 3 --buscar "old cash register"`; repetir la misma búsqueda trae otra opción. También sirve un clip propio copiado como `clips/3.mp4`.
5. **Armar.** `V armar <id>` genera la voz y `videos/<id>/video.mp4`, y rehace `hoja.jpg` con cuadros del video. Con `--musica <archivo>` agrega música de fondo, que tiene que tener licencia para uso comercial.
6. **Revisar.** Mirá la hoja: subtítulos legibles y sin errores, carteles completos, cierre con el logo. La duración tiene que quedar entre 20 y 45 segundos; si no, ajustá el guion.
7. **Subir.** `V subir <id>` lo deja en «Listos» con los créditos de las tomas.

Al terminar, decí qué video quedó listo para aprobar, cuánto dura, qué datos comprobaste y con qué fuentes, y si salió sin voz.

## Ideas nuevas

Escribí un JSON con `title`, `scenes`, `caption`, `hashtags` y `facts` y cargalo con `V crear <archivo.json>`. Queda en «Ideas»: la persona elige cuáles producir.

Cada escena es `{ text, highlight, cardTitle, cardSubtitle, footage }`: la oración que se dice, la palabra que se resalta (copiada tal cual de `text`), un cartel opcional (`""` si no lleva) y qué se ve, en inglés.

El formato es una historia o curiosidad real, de 6 a 9 escenas y 70 a 90 palabras, en español rioplatense. La primera escena engancha con algo concreto. El cierre la conecta con quien tiene un negocio. No es un aviso, y no lleva cifras, estudios ni clientes inventados.
