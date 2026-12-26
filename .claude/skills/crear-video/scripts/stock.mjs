/**
 * La primera toma sin usar que alcance para 1080x1920. Van primero las verticales; una
 * horizontal se recorta al centro y necesita al menos 1080 de alto para no verse borrosa.
 */
export function pickClip(videos, used) {
  const options = [];
  for (const video of videos) {
    if (used.has(video.id) || video.duration < 4) continue;
    // El archivo más chico de los que sirven: los 4K pesan mucho más y casi no se nota.
    const file = video.files.filter((f) => Math.min(f.width, f.height) >= 1080).sort((a, b) => a.height - b.height)[0];
    if (file) options.push({ id: video.id, link: file.url, author: video.author, page: video.page, vertical: file.height > file.width });
  }
  return options.find((o) => o.vertical) ?? options[0] ?? null;
}
