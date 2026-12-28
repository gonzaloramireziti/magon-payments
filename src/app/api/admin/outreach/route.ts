import type { NextRequest } from "next/server";
import { requireActor } from "@/lib/admin/access";
import { getBoard, importProspects, markContacted, markFollowedUp, markReplied, saveSettings, setOutcome } from "@/lib/outreach/service";
import { readJson, routeError } from "@/lib/route";
import { errorJson, okJson } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// GET → bandeja de hoy, seguimientos, en espera y resultados por rubro.
export async function GET(request: NextRequest) {
  const actor = await requireActor(request, "manage");
  if (actor instanceof Response) return actor;
  try {
    return okJson(await getBoard(actor));
  } catch (error) {
    return routeError("outreach", "024", error);
  }
}

// POST { action, ... }: import { items } · settings { dailyLimit?, categories?, notifyMe? } ·
// contacted { id, channel } · followedUp { id } · replied { id, notes?, interestLevel? } ·
// outcome { id, status }. Ninguna acción le envía nada al negocio.
export async function POST(request: NextRequest) {
  const actor = await requireActor(request, "manage");
  if (actor instanceof Response) return actor;
  try {
    const body = await readJson(request);
    switch (body.action) {
      case "import":
        return okJson(await importProspects(body.items));
      case "settings":
        await saveSettings(actor, body);
        return okJson({});
      case "contacted":
        await markContacted(actor, body);
        return okJson({});
      case "followedUp":
        await markFollowedUp(body.id);
        return okJson({});
      case "replied":
        return okJson(await markReplied(actor, body));
      case "outcome":
        await setOutcome(body);
        return okJson({});
      default:
        return errorJson("Pedido inválido", 400, "INVALID_BODY");
    }
  } catch (error) {
    return routeError("outreach", "024", error);
  }
}
