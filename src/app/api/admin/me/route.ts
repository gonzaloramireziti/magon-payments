import type { NextRequest } from "next/server";
import { requireActor } from "@/lib/admin/access";
import { ADMIN_COOKIE, renewSessionToken, sessionCookie, sessionMaxAge } from "@/lib/admin/auth";
import { okJson } from "@/lib/http";

export const dynamic = "force-dynamic";

// El panel la consulta al abrirse y cada tanto: si la sesión tiene más de un día, la renueva.
export async function GET(request: NextRequest) {
  const session = await requireActor(request);
  if (session instanceof Response) return session;
  const response = okJson({ me: { id: session.userId, name: session.name, email: session.email, emergency: session.userId === null, role: session.role, permissions: session.permissions } });
  const renewed = renewSessionToken(request.cookies.get(ADMIN_COOKIE)?.value);
  if (renewed && session.userId) response.cookies.set(sessionCookie(request, renewed, sessionMaxAge(session.userId)));
  return response;
}
