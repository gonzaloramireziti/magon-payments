import type { NextRequest } from "next/server";
import { requireActor } from "@/lib/admin/access";
import { okJson } from "@/lib/http";
import { produceVideo } from "@/lib/marketing/produce";
import { readJson, routeError } from "@/lib/route";

export const dynamic = "force-dynamic";
// Con tomas de archivo lleva uno o dos minutos; generarlas con IA, varios más.
export const maxDuration = 800;

// POST { id, style?: "stock" | "realistic" } → arma el video de la idea y responde cuando quedó en «Listos».
export async function POST(request: NextRequest) {
  const actor = await requireActor(request, "manage");
  if (actor instanceof Response) return actor;
  try {
    const { id, style } = await readJson(request);
    return okJson({ idea: await produceVideo(actor, id, style) });
  } catch (error) {
    return routeError("marketing/render", "022", error);
  }
}
