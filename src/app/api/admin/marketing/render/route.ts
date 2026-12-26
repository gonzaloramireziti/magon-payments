import type { NextRequest } from "next/server";
import { requireActor } from "@/lib/admin/access";
import { okJson } from "@/lib/http";
import { produceVideo } from "@/lib/marketing/produce";
import { readJson, routeError } from "@/lib/route";

export const dynamic = "force-dynamic";
// Armar un video de 30 segundos lleva uno o dos minutos.
export const maxDuration = 300;

// POST { id } → arma el video de la idea y responde cuando quedó en «Listos».
export async function POST(request: NextRequest) {
  const actor = await requireActor(request, "manage");
  if (actor instanceof Response) return actor;
  try {
    const { id } = await readJson(request);
    return okJson({ idea: await produceVideo(actor, id) });
  } catch (error) {
    return routeError("marketing/render", "022", error);
  }
}
