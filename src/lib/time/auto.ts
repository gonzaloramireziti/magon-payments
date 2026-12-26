// Reglas del cronómetro automático. Sin dependencias: las usan el servidor, el panel y los tests.

/** Sin señales del panel durante este tiempo, el rato se cierra en la última señal. */
export const STALE_MS = 10 * 60_000;
/** Cada cuánto avisa el panel que se está usando. */
export const BEAT_MS = 60_000;
/** Cuánto tiene que quedar abierto un ticket para que el tiempo pase a él (hojear no cuenta). */
export const DWELL_MS = 20_000;

/** Minutos de un rato automático: redondeados, 0 si no llegó a medio minuto y como mucho 24 h. */
export function autoMinutes(since: string, endMs: number): number {
  return Math.min(1440, Math.max(0, Math.round((endMs - new Date(since).getTime()) / 60_000)));
}

/** Señal que corresponde mandar ahora, o null si no hace falta. */
export function nextBeat(input: {
  now: number;
  lastInput: number;
  last: { at: number; ticketId: string | null } | null;
  target: { ticketId: string | null; since: number };
}): { ticketId: string | null } | null {
  const { now, lastInput, last, target } = input;
  if (!last) return { ticketId: target.ticketId };
  // Nadie tocó el panel desde la última señal.
  if (lastInput <= last.at) return null;
  const settled = now - target.since >= DWELL_MS;
  if (target.ticketId !== last.ticketId && settled) return { ticketId: target.ticketId };
  return now - last.at >= BEAT_MS ? { ticketId: last.ticketId } : null;
}
