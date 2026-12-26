export function required(name: string, value: string | undefined | null): string {
  if (!value || value.trim() === "") {
    throw new Error(`Falta la variable de entorno ${name}`);
  }
  return value;
}

function bool(value: string | undefined, fallback = false): boolean {
  if (value === undefined) return fallback;
  return ["1", "true", "yes", "on"].includes(value.toLowerCase());
}

export const appUrl =
  process.env.NEXT_PUBLIC_APP_URL ?? process.env.APP_URL ?? "http://localhost:3000";

export const apiBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL ?? appUrl;

export const galiopay = {
  mode: (process.env.GALIOPAY_MODE ?? "mock") as "mock" | "live",
  baseUrl: process.env.GALIOPAY_API_BASE_URL ?? "",
  createPaymentPath: process.env.GALIOPAY_CREATE_PAYMENT_PATH ?? "/v1/payments",
  clientId: process.env.GALIOPAY_CLIENT_ID ?? "",
  apiKey: process.env.GALIOPAY_API_KEY ?? "",
  authMode: (process.env.GALIOPAY_AUTH_MODE ?? "bearer") as
    | "bearer"
    | "header"
    | "basic"
    | "body",
  apiKeyHeader: process.env.GALIOPAY_API_KEY_HEADER ?? "x-api-key",
  webhookSecret: process.env.GALIOPAY_WEBHOOK_SECRET ?? "",
  webhookToken: process.env.GALIOPAY_WEBHOOK_TOKEN ?? "",
  webhookToleranceSeconds: Number(process.env.GALIOPAY_WEBHOOK_TOLERANCE ?? 300),
  currency: process.env.GALIOPAY_CURRENCY ?? "ARS",
  sandbox: bool(process.env.GALIOPAY_SANDBOX, false),
  timeoutMs: Number(process.env.GALIOPAY_TIMEOUT_MS ?? 15000),
  isLive: (process.env.GALIOPAY_MODE ?? "mock") === "live",
};

export const subscription = {
  dueDay: Number(process.env.SUBSCRIPTION_DUE_DAY ?? 10),
  timezone: process.env.SUBSCRIPTION_TIMEZONE ?? "America/Argentina/Buenos_Aires",
};

export const adminApiKey = process.env.ADMIN_API_KEY ?? "";
export const adminUsername = process.env.ADMIN_USERNAME ?? "admin";
export const adminPassword = process.env.ADMIN_PASSWORD ?? "";
export const adminSessionSecret = process.env.ADMIN_SESSION_SECRET ?? "";
export const cronSecret = process.env.CRON_SECRET ?? "";
export const corsOrigins = process.env.CORS_ORIGINS ?? "*";

export const usdRateApi =
  process.env.USD_RATE_API ?? "https://dolarapi.com/v1/dolares/oficial";
export const usdRateFallback = Number(process.env.USD_RATE_FALLBACK ?? 0);

// Avisos a usuarios del panel. Cada canal se habilita solo si tiene sus variables.
export const notify = {
  panelUrl: process.env.PANEL_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? appUrl,
  resendApiKey: process.env.RESEND_API_KEY ?? "",
  emailFrom: process.env.NOTIFY_EMAIL_FROM ?? "",
  evolutionUrl: process.env.EVOLUTION_API_URL ?? "",
  evolutionKey: process.env.EVOLUTION_API_KEY ?? "",
  evolutionInstance: process.env.EVOLUTION_INSTANCE ?? "",
  timeoutMs: Number(process.env.NOTIFY_TIMEOUT_MS ?? 6000),
  // Canal de Discord del equipo (opcional) para las alertas de reuniones y tickets demorados.
  discordAlertsWebhook: process.env.DISCORD_ALERTS_WEBHOOK ?? "",
};

// Buscador de prospectos: proveedor de búsqueda web (uno de los dos; si están ambos se usa Serper).
export const prospectFinder = {
  serperApiKey: process.env.SERPER_API_KEY ?? "",
  braveApiKey: process.env.BRAVE_SEARCH_API_KEY ?? "",
  timeoutMs: Number(process.env.PROSPECT_SEARCH_TIMEOUT_MS ?? 12000),
  // Dominio público de las demos que se mandan a los prospectos (ej. https://demo.magonsoftware.com).
  // Tiene que apuntar a este mismo deploy. Sin configurar, se usa la URL del backend.
  demoBaseUrl: (process.env.PROSPECT_DEMO_BASE_URL ?? "").trim() || appUrl,
};

// Marketing: tomas de archivo y voz de los videos.
export const pixabayApiKey = (process.env.PIXABAY_API_KEY ?? "").trim();
/** Generador de tomas con IA (fal.ai) para los videos realistas. */
export const falKey = (process.env.FAL_KEY ?? "").trim();
export const elevenlabs = {
  apiKey: (process.env.ELEVENLABS_API_KEY ?? "").trim(),
  voiceId: (process.env.ELEVENLABS_VOICE_ID ?? "").trim(),
};

// Marketing: cuenta profesional de Instagram donde se publican los reels aprobados.
export const instagram = {
  userId: process.env.INSTAGRAM_USER_ID ?? "",
  accessToken: process.env.INSTAGRAM_ACCESS_TOKEN ?? "",
  graphUrl: process.env.INSTAGRAM_GRAPH_URL ?? "https://graph.facebook.com/v27.0",
};

// Clave de la bóveda de credenciales (32 bytes en base64). Nunca va al repo ni al navegador.
export const vaultKeyRaw = process.env.VAULT_KEY ?? "";

export function supabaseConfig(): { url: string; serviceRoleKey: string } {
  return {
    url: required("SUPABASE_URL", process.env.SUPABASE_URL),
    serviceRoleKey: required("SUPABASE_SERVICE_ROLE_KEY", process.env.SUPABASE_SERVICE_ROLE_KEY),
  };
}

export function webhookUrl(): string {
  return `${appUrl.replace(/\/$/, "")}/api/webhooks/galiopay`;
}

export function assertGaliopayConfigured(): void {
  if (!galiopay.isLive) return;
  required("GALIOPAY_API_BASE_URL", galiopay.baseUrl);
  required("GALIOPAY_CLIENT_ID", galiopay.clientId);
  required("GALIOPAY_API_KEY", galiopay.apiKey);
}

export function debugFlag(): boolean {
  return bool(process.env.MAGON_DEBUG, false);
}
