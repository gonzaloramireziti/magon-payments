import { beforeEach, describe, expect, it, vi } from "vitest";

const machine = vi.hoisted(() => ({ status: "running", stop: vi.fn(async () => {}), readFileToBuffer: vi.fn(), exists: true }));
const service = vi.hoisted(() => ({
  animationOf: vi.fn(),
  collectAnimation: vi.fn(),
  dropAnimation: vi.fn(async (_run: unknown, message: string | null) => ({ lastError: message })),
}));

vi.mock("@vercel/sandbox", () => {
  class APIError extends Error {
    response = { status: 404 };
  }
  return {
    APIError,
    Sandbox: {
      get: async () => {
        if (!machine.exists) throw new APIError("no existe");
        return machine;
      },
    },
  };
});
vi.mock("@/lib/marketing/service", () => service);
vi.mock("@/lib/integrations/service", () => ({}));
vi.mock("@/lib/marketing/produce", () => ({}));
vi.mock("@/lib/marketing/media", () => ({}));

import { advanceAnimation, cancelAnimation } from "@/lib/marketing/animate";

const run = { id: "idea", run: "abc", startedAt: 0 };
const idea = { id: "idea" };
const MINUTE = 60_000;

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  machine.status = "running";
  machine.exists = true;
  machine.readFileToBuffer.mockResolvedValue(null);
  service.animationOf.mockResolvedValue({ idea, run });
  service.collectAnimation.mockResolvedValue(null);
});

describe("advanceAnimation", () => {
  it("no hace nada si la idea no se está animando", async () => {
    service.animationOf.mockResolvedValue({ idea, run: null });
    expect(await advanceAnimation("idea")).toBeNull();
  });

  it("junta el video subido y apaga la máquina", async () => {
    service.collectAnimation.mockResolvedValue({ id: "idea", status: "ready" });
    expect(await advanceAnimation("idea")).toEqual({ id: "idea", status: "ready" });
    expect(machine.stop).toHaveBeenCalled();
  });

  it("espera mientras Claude trabaja", async () => {
    expect(await advanceAnimation("idea", 40 * MINUTE)).toBe(idea);
    expect(service.dropAnimation).not.toHaveBeenCalled();
  });

  it("espera a que aparezca la máquina, pero no para siempre", async () => {
    machine.exists = false;
    expect(await advanceAnimation("idea", 2 * MINUTE)).toBe(idea);
    await advanceAnimation("idea", 11 * MINUTE);
    expect(service.dropAnimation).toHaveBeenCalledWith(run, expect.stringContaining("no llegó a empezar"));
  });

  it("si se apagó sin video, avisa", async () => {
    machine.status = "stopped";
    await advanceAnimation("idea", 111 * MINUTE);
    expect(service.dropAnimation).toHaveBeenCalledWith(run, expect.stringContaining("Se acabó el tiempo"));
  });

  it("si Claude falló, muestra su motivo", async () => {
    machine.readFileToBuffer.mockImplementation(async ({ path }: { path: string }) =>
      Buffer.from(path === "fallo.txt" ? "claude\n" : JSON.stringify({ result: "Credit balance is too low" }))
    );
    await advanceAnimation("idea", 5 * MINUTE);
    expect(service.dropAnimation).toHaveBeenCalledWith(run, "Claude no llegó a terminar la animación: Credit balance is too low");
    expect(machine.stop).toHaveBeenCalled();
  });
});

it("cancelar suelta la idea y apaga la máquina", async () => {
  await cancelAnimation("idea");
  expect(service.dropAnimation).toHaveBeenCalledWith(run, null);
  expect(machine.stop).toHaveBeenCalled();
});
