import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { rateLimitMessage } from "./anthropicErrors";

const error = (message: string, headers: Record<string, string> = {}) =>
  Anthropic.APIError.generate(429, { type: "error", error: { type: "rate_limit_error", message } }, undefined, new Headers(headers)) as InstanceType<
    typeof Anthropic.RateLimitError
  >;

describe("rateLimitMessage", () => {
  it("con retry-after dice cuánto esperar", () => {
    expect(rateLimitMessage(error("too fast", { "retry-after": "12" }))).toBe(
      "Anthropic frenó el pedido de tu cuenta. Probá de nuevo en 12 segundos. Motivo: too fast"
    );
    expect(rateLimitMessage(error("x", { "retry-after": "90" }))).toContain("en 2 minutos");
  });

  it("sin retry-after manda a revisar la cuenta y muestra el motivo", () => {
    const message = rateLimitMessage(error("usage limits reached"));
    expect(message).toContain("platform.claude.com/spending");
    expect(message).toContain("Motivo: usage limits reached");
  });
});
