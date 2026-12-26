import { describe, expect, it } from "vitest";
import { autoMinutes, BEAT_MS, DWELL_MS, nextBeat } from "./auto";

const T = 1_000_000_000_000;

describe("cronómetro automático", () => {
  it("arranca apenas se abre el panel", () => {
    expect(nextBeat({ now: T, lastInput: T, last: null, target: { ticketId: null, since: T } })).toEqual({ ticketId: null });
  });
  it("sin actividad no manda señales", () => {
    const last = { at: T, ticketId: null };
    expect(nextBeat({ now: T + 5 * BEAT_MS, lastInput: T - 1, last, target: { ticketId: null, since: 0 } })).toBeNull();
  });
  it("con actividad manda una por minuto", () => {
    const base = { lastInput: T + 1, last: { at: T, ticketId: "a" }, target: { ticketId: "a", since: 0 } };
    expect(nextBeat({ ...base, now: T + BEAT_MS - 1 })).toBeNull();
    expect(nextBeat({ ...base, now: T + BEAT_MS })).toEqual({ ticketId: "a" });
  });
  it("pasa al ticket abierto recién cuando queda un rato en pantalla", () => {
    const base = { lastInput: T + 1, last: { at: T, ticketId: null }, target: { ticketId: "b", since: T } };
    expect(nextBeat({ ...base, now: T + DWELL_MS - 1 })).toBeNull();
    expect(nextBeat({ ...base, now: T + DWELL_MS })).toEqual({ ticketId: "b" });
  });
  it("redondea y descarta lo que no llega a medio minuto", () => {
    const since = new Date(T).toISOString();
    expect(autoMinutes(since, T + 20_000)).toBe(0);
    expect(autoMinutes(since, T + 90_000)).toBe(2);
    expect(autoMinutes(since, T - 5_000)).toBe(0);
    expect(autoMinutes(since, T + 48 * 3_600_000)).toBe(1440);
  });
});
