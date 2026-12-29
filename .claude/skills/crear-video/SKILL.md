---
name: crear-video
description: Arma los videos cortos de Marketing de Magon (reels verticales con voz, subtítulos, carteles y cierre con logo) a partir de las ideas elegidas en el panel, y los sube al panel para aprobarlos. Usar cuando pidan crear, armar, producir o rehacer un video, un reel o el contenido de Instagram de Magon, o generar ideas de videos.
---

# Crear video

Lleva una idea de «Para producir» a un video en «Listos». Es lo mismo que el botón «Crear video» del panel, más la comprobación de datos y la revisión. La publicación en Instagram la aprueba una persona desde el panel (Marketing → Listos → Aprobar y publicar): no publiques por otro medio.

Los comandos se corren desde la raíz del repo. `V` es `node .claude/skills/crear-video/scripts/video.mjs`.

## Preparación

Necesita las dependencias del repo (`npm install` en la raíz). En `.claude/skills/crear-video/.env` van la URL del panel y su clave (ver `.env.example`); las de tomas y voz están en el servidor del panel (Vercel). Si falta una, pedile a la persona que la cargue ella; no la pidas por el chat.

## Pasos

1. **Elegir la idea.** `V lista` muestra las que están para producir. Si no hay ninguna, ofrecé escribir ideas nuevas (abajo). Con varias, hacé la que pidieron o la más vieja.
2. **Bajarla.** `V bajar <id>` crea `videos/<id>/idea.json`.
3. **Comprobar los datos.** Buscá en la web cada elemento de `facts` y cualquier otro hecho del guion, en una fuente confiable. Si algo es falso o no se puede confirmar, corregí el guion en `idea.json`, guardalo con `V guardar <id>` y contalo al final. No produzcas un video con un dato sin confirmar.
4. **Armar.** `V armar <id>` arma el video en el servidor del panel (tomas, voz, subtítulos y cierre), lo deja en «Listos» y lo baja a `videos/<id>/video.mp4` con una hoja de cuadros, `hoja.jpg`.
5. **Revisar.** Mirá la hoja: cada toma tiene que corresponder a lo que se dice, sin marcas ajenas, texto ni marcas de agua; subtítulos legibles, carteles completos y cierre con el logo. La duración tiene que quedar entre 20 y 45 segundos.
6. **Corregir si hace falta.** Cambiá `footage` o el texto de la escena en `idea.json`, `V guardar <id>` y `V armar <id>` de nuevo. Rehacer también rota las tomas y vuelve a gastar cuota de voz.

Al terminar, decí qué video quedó listo para aprobar, cuánto dura, qué datos comprobaste y con qué fuentes, y si salió sin voz.

## Video dibujado con CODE ART

Para un video animado en vez de tomas de archivo se usa CODE ART, que vive fuera del repo (`C:/code/code-art`; este repo es público y su motor no se sube). Trabajá en esa carpeta siguiendo su `AGENTS.md` y su `METODO.md`, con el guion de la idea del panel, y al terminar subilo con `V subir <id> <ruta/al/video.mp4>`: queda en «Listos». Si pesa más de lo que admite Supabase, el comando lo comprime.

## Ideas nuevas

Escribí un JSON con `title`, `scenes`, `caption`, `hashtags` y `facts` y cargalo con `V crear <archivo.json>`. Queda en «Ideas»: la persona elige cuáles producir.

Cada escena es `{ text, highlight, cardTitle, cardSubtitle, footage }`: la oración que se dice, la palabra que se resalta (copiada tal cual de `text`), un cartel opcional (`""` si no lleva) y qué se ve, en inglés.

El formato es una historia o curiosidad real, de 6 a 9 escenas y 70 a 90 palabras, en español rioplatense. La primera escena engancha con algo concreto. El cierre la conecta con quien tiene un negocio. No es un aviso, y no lleva cifras, estudios ni clientes inventados.
