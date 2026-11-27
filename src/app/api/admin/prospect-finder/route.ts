import type { NextRequest } from "next/server";
import { requireActor } from "@/lib/admin/access";
import { finderConfig, listFinds, promoteFind, runSearch, setFindStatus } from "@/lib/prospects/finder/service";
import { readJson, routeError } from "@/lib/route";
import { errorJson, okJson } from "@/lib/http";

export const dynamic = "force-dynamic";
// Una tanda de 5 búsquedas puede tardar más que el límite por defecto.
export const maxDuration = 60;

// GET ?type=whatsapp-checkout → configuración, cuentas encontradas y últimas búsquedas.
export async function GET(request: NextRequest) {
  const actor = await requireActor(request, "manage");
  if (actor instanceof Response) return actor;
  try {
    const config = finderConfig();
    const type = request.nextUrl.searchParams.get("type") || config.projectTypes[0].id;
    return okJson({ config, ...(await listFinds(type)) });
  } catch (error) {
    return routeError("prospect-finder", "019", error);
  }
}

// POST { search: { projectType, localityId?, categoryId?, batch? } } corre búsquedas;
// { promote: { id, notes?, interestLevel?, phone? } } levanta a Prospectos;
// { status: { id, status } } marca contactado / descartado / nuevo.
export async function POST(request: NextRequest) {
  const actor = await requireActor(request, "manage");
  if (actor instanceof Response) return actor;
  try {
    const body = await readJson(request);
    if (body.search && typeof body.search === "object") {
      return okJson(await runSearch(body.search as Record<string, unknown>, actor.userId));
    }
    if (body.promote && typeof body.promote === "object") {
      return okJson(await promoteFind(body.promote as Record<string, unknown>, actor.userId));
    }
    if (body.status && typeof body.status === "object") {
      const { id, status } = body.status as { id?: unknown; status?: unknown };
      if (typeof id !== "string" || !id) return errorJson("Falta el id", 400, "MISSING_ID");
      return okJson({ find: await setFindStatus(id, status) });
    }
    return errorJson("Pedido inválido", 400, "INVALID_BODY");
  } catch (error) {
    return routeError("prospect-finder", "019", error);
  }
}
