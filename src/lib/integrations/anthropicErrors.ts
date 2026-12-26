import type Anthropic from "@anthropic-ai/sdk";

/**
 * Un 429 de Anthropic puede ser un pico de pedidos (se resuelve esperando) o el tope de la cuenta
 * (no). Solo se sugiere esperar cuando Anthropic dice cuánto; siempre se muestra su motivo.
 */
export function rateLimitMessage(error: InstanceType<typeof Anthropic.RateLimitError>): string {
  const seconds = Number(error.headers?.get("retry-after"));
  const advice =
    seconds > 0
      ? `Probá de nuevo en ${seconds < 60 ? `${Math.ceil(seconds)} segundos` : `${Math.ceil(seconds / 60)} minutos`}.`
      : "Revisá el crédito y los límites de tu cuenta en platform.claude.com/spending.";
  return `Anthropic frenó el pedido de tu cuenta. ${advice}${error.apiMessage ? ` Motivo: ${error.apiMessage}` : ""}`;
}
