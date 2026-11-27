/**
 * Datos de una reunión (migración 017): presencial con dirección opcional, o virtual por
 * Google Meet, Discord, WhatsApp o Zoom con link opcional. Sin dependencias de servidor: lo usan
 * la API, el aviso del cron y el panel.
 */

export const MEETING_MODES = ["in_person", "virtual"] as const;
export type MeetingMode = (typeof MEETING_MODES)[number];

export const MEETING_PLATFORMS = ["meet", "discord", "whatsapp", "zoom"] as const;
export type MeetingPlatform = (typeof MEETING_PLATFORMS)[number];

export const PLATFORM_LABEL: Record<MeetingPlatform, string> = {
  meet: "Google Meet",
  discord: "Discord",
  whatsapp: "WhatsApp",
  zoom: "Zoom",
};

export type MeetingFields = {
  meeting_mode: MeetingMode | null;
  location: string | null;
  platform: MeetingPlatform | null;
  meeting_url: string | null;
};

export class MeetingError extends Error {
  code: string;
  statusCode = 400;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().slice(0, max);
  return trimmed || null;
}

/** Acepta el link con o sin https:// y lo devuelve completo. */
export function normalizeUrl(value: unknown): string | null {
  const raw = text(value, 500);
  if (!raw) return null;
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const url = new URL(withScheme);
    if (!url.hostname.includes(".")) throw new Error("host");
    return url.toString();
  } catch {
    throw new MeetingError("INVALID_URL", "El link de la reunión no es válido");
  }
}

/**
 * Pasa lo que llega del panel (meetingMode, location, platform, meetingUrl) a columnas.
 * Sin `meetingMode` limpia todo (recordatorio común). Presencial ignora plataforma y link;
 * virtual exige plataforma e ignora la dirección.
 */
export function parseMeeting(raw: Record<string, unknown>): MeetingFields {
  const mode = raw.meetingMode;
  if (mode === undefined || mode === null || mode === "") {
    return { meeting_mode: null, location: null, platform: null, meeting_url: null };
  }
  if (mode === "in_person") {
    return { meeting_mode: "in_person", location: text(raw.location, 300), platform: null, meeting_url: null };
  }
  if (mode === "virtual") {
    if (!(MEETING_PLATFORMS as readonly string[]).includes(raw.platform as string)) {
      throw new MeetingError("MISSING_PLATFORM", "Elegí por dónde es la reunión virtual");
    }
    return { meeting_mode: "virtual", location: null, platform: raw.platform as MeetingPlatform, meeting_url: normalizeUrl(raw.meetingUrl) };
  }
  throw new MeetingError("INVALID_MODE", "La reunión es presencial o virtual");
}

/** «Presencial · Av. Siempre Viva 742» / «Google Meet · https://…», o null si no es reunión. */
export function meetingSummary(m: MeetingFields): string | null {
  if (m.meeting_mode === "in_person") return m.location ? `Presencial · ${m.location}` : "Presencial";
  if (m.meeting_mode === "virtual" && m.platform) {
    return m.meeting_url ? `${PLATFORM_LABEL[m.platform]} · ${m.meeting_url}` : PLATFORM_LABEL[m.platform];
  }
  return null;
}

/** Link para abrir la dirección en Google Maps. */
export function mapsUrl(location: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(location)}`;
}

/** Mensaje de Discord «reunión en 1 hora» (migración 018). */
export function buildMeetingPreAlert(
  meeting: MeetingFields & { title: string; due_at: string; notes: string | null; about: string | null },
  panelUrl = ""
): string {
  const time = new Intl.DateTimeFormat("es-AR", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "America/Argentina/Buenos_Aires",
  }).format(new Date(meeting.due_at));
  const place = meetingSummary(meeting);
  return [
    `⏳ **En 1 hora:** ${meeting.title} (${time} hs)`,
    meeting.about,
    place ? (meeting.meeting_mode === "in_person" ? `📍 ${place}` : `🎥 ${place}`) : null,
    meeting.notes ? meeting.notes.slice(0, 500) : null,
    panelUrl ? `${panelUrl.replace(/\/$/, "")}/admin#inicio` : null,
  ]
    .filter(Boolean)
    .join("\n");
}
