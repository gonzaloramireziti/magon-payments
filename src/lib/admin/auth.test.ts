import { afterEach, describe, expect, it, vi } from "vitest";
import { createSessionToken, ENV_USER_ID, readSessionToken, renewSessionToken } from "./auth";

const HOUR = 3_600_000;
const user = { id: "u1", name: "Ana", email: "ana@example.com" };

afterEach(() => vi.useRealTimers());

function at(ms: number) {
  vi.useFakeTimers();
  vi.setSystemTime(ms);
}

describe("sesión del panel", () => {
  it("dura 30 días para los usuarios y 12 horas para el acceso de emergencia", () => {
    at(0);
    const token = createSessionToken(user);
    const emergency = createSessionToken({ id: ENV_USER_ID, name: "Administrador" });
    vi.setSystemTime(13 * HOUR);
    expect(readSessionToken(token)).toEqual({ userId: "u1", name: "Ana", email: "ana@example.com" });
    expect(readSessionToken(emergency)).toBeNull();
    vi.setSystemTime(31 * 24 * HOUR);
    expect(readSessionToken(token)).toBeNull();
  });
  it("se renueva después de un día de uso, salvo la de emergencia", () => {
    at(0);
    const token = createSessionToken(user);
    const emergency = createSessionToken({ id: ENV_USER_ID, name: "Administrador" });
    vi.setSystemTime(2 * HOUR);
    expect(renewSessionToken(token)).toBeNull();
    expect(renewSessionToken(emergency)).toBeNull();
    vi.setSystemTime(25 * HOUR);
    const renewed = renewSessionToken(token);
    vi.setSystemTime(30 * 24 * HOUR + HOUR);
    expect(readSessionToken(token)).toBeNull();
    expect(readSessionToken(renewed)?.userId).toBe("u1");
  });
  it("no renueva un token alterado", () => {
    expect(renewSessionToken(`${createSessionToken(user)}x`)).toBeNull();
  });
});
