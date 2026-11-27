import type { NextRequest } from "next/server";
import { requireActor } from "@/lib/admin/access";
import { deleteProspect, listProspects, saveProspect, sendToSales } from "@/lib/prospects/service";
import { readJson, routeError } from "@/lib/route";
import { errorJson, okJson } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const actor = await requireActor(request, "manage");
  if (actor instanceof Response) return actor;
  try {
    return okJson({ prospects: await listProspects() });
  } catch (error) {
    return routeError("prospects", "016", error);
  }
}

// POST { ...prospecto } crea o edita; { toSales: id } lo pasa a Ventas.
export async function POST(request: NextRequest) {
  const actor = await requireActor(request, "manage");
  if (actor instanceof Response) return actor;
  try {
    const body = await readJson(request);
    if (typeof body.toSales === "string") {
      const result = await sendToSales(body.toSales, actor.userId);
      return okJson(result);
    }
    const prospect = await saveProspect(body, actor.userId);
    return okJson({ prospect });
  } catch (error) {
    return routeError("prospects", "016", error);
  }
}

export async function DELETE(request: NextRequest) {
  const actor = await requireActor(request, "manage");
  if (actor instanceof Response) return actor;
  const id = request.nextUrl.searchParams.get("id") ?? "";
  if (!id) return errorJson("Falta el id", 400, "MISSING_ID");
  try {
    await deleteProspect(id);
    return okJson({ deleted: true });
  } catch (error) {
    return routeError("prospects", "016", error);
  }
}
