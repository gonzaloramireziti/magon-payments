import { NextResponse, type NextRequest } from "next/server";

const ALLOWED_METHODS = "GET,POST,PUT,PATCH,DELETE,OPTIONS";
const ALLOWED_HEADERS =
  "content-type, authorization, x-magon-client-key, x-admin-key, x-cron-secret, x-galiopay-token, x-galiopay-signature, x-galiopay-timestamp, x-galiopay-event-id";

const ADMIN_REFERRER_HOSTS = ["crm.magonsoftware.com"];

function comesFromAdminReferrer(request: NextRequest): boolean {
  const referer = request.headers.get("referer");
  if (!referer) return false;
  try {
    return ADMIN_REFERRER_HOSTS.includes(new URL(referer).hostname.toLowerCase());
  } catch {
    return false;
  }
}

function resolveOrigin(requestOrigin: string | null): string | null {
  const configured = (process.env.CORS_ORIGINS ?? "*").trim();
  if (configured === "" || configured === "*") return "*";
  if (!requestOrigin) return null;
  const allowlist = configured
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  return allowlist.includes(requestOrigin) ? requestOrigin : null;
}

function applyCors(response: NextResponse, allowOrigin: string | null): NextResponse {
  if (allowOrigin) {
    response.headers.set("access-control-allow-origin", allowOrigin);
    if (allowOrigin !== "*") response.headers.append("vary", "Origin");
  }
  response.headers.set("access-control-allow-methods", ALLOWED_METHODS);
  response.headers.set("access-control-allow-headers", ALLOWED_HEADERS);
  response.headers.set("access-control-max-age", "86400");
  return response;
}

// Dominio de las demos para prospectos (PROSPECT_DEMO_BASE_URL). Ahí solo se sirven las demos: el panel,
// la API y la home no existen para quien recibe el link.
function hostOf(raw: string | undefined): string | null {
  if (!raw?.trim()) return null;
  try {
    return new URL(raw.trim()).hostname.toLowerCase();
  } catch {
    return null;
  }
}

// Si el dominio de demos es el mismo que el del panel, no se restringe nada (no te deja afuera del panel).
function demoHost(): string | null {
  const demo = hostOf(process.env.PROSPECT_DEMO_BASE_URL);
  return demo && demo !== hostOf(process.env.NEXT_PUBLIC_APP_URL) ? demo : null;
}

const DEMO_HOME = "/prospects/whatsapp-checkout";

export function middleware(request: NextRequest) {
  const host = (request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? "").split(":")[0].toLowerCase();
  const demo = demoHost();
  if (demo && host === demo) {
    if (request.nextUrl.pathname.startsWith("/prospects/")) return NextResponse.next();
    return NextResponse.redirect(new URL(DEMO_HOME, request.url));
  }

  if (!request.nextUrl.pathname.startsWith("/api")) {
    if (request.nextUrl.pathname === "/" && comesFromAdminReferrer(request)) {
      return NextResponse.redirect(new URL("/admin", request.url));
    }
    return NextResponse.next();
  }

  const allowOrigin = resolveOrigin(request.headers.get("origin"));

  if (request.method === "OPTIONS") {
    return applyCors(new NextResponse(null, { status: 204 }), allowOrigin);
  }

  return applyCors(NextResponse.next(), allowOrigin);
}

export const config = {
  matcher: ["/", "/api/:path*", "/admin/:path*", "/admin", "/pago/:path*", "/mock-checkout/:path*", "/privacidad"],
};