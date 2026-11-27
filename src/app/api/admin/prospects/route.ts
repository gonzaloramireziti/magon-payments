import type { NextRequest } from "next/server";
import { requireActor } from "@/lib/admin/access";
import { deleteMeeting, deleteProspect, listMeetings, listProspects, saveMeeting, saveProspect, sendToSales } from "@/lib/prospects/service";
import { readJson, routeError } from "@/lib/route";
import { errorJson, okJson } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const actor = await requireActor(request, "manage");
  if (actor instanceof Response) return actor;
  try {
    // ?meetings=<id del prospecto> → sus reuniones.
    const meetingsOf = request.nextUrl.searchParams.get("meetings");
    if (meetingsOf) return okJson({ meetings: await listMeetings(meetingsOf) });
    return okJson({ prospects: await listProspects() });
  } catch (error) {
    return routeError("prospects", "016/017", error);
  }
}

// POST { ...prospecto } crea o edita; { toSales: id } lo pasa a Ventas;
// { meeting: { prospectId, dueAt, meetingMode, ... } } crea o edita una reunión.
export async function POST(request: NextRequest) {
  const actor = await requireActor(request, "manage");
  if (actor instanceof Response) return actor;
  try {
    const body = await readJson(request);
    if (body.meeting && typeof body.meeting === "object") {
      const meeting = await saveMeeting(body.meeting as Record<string, unknown>, actor.userId);
      return okJson({ meeting });
    }
    if (typeof body.toSales === "string") {
      const result = await sendToSales(body.toSales, actor.userId);
      return okJson(result);
    }
    const prospect = await saveProspect(body, actor.userId);
    return okJson({ prospect });
  } catch (error) {
    return routeError("prospects", "016/017", error);
  }
}

export async function DELETE(request: NextRequest) {
  const actor = await requireActor(request, "manage");
  if (actor instanceof Response) return actor;
  const meetingId = request.nextUrl.searchParams.get("meeting");
  const id = request.nextUrl.searchParams.get("id") ?? "";
  if (!id && !meetingId) return errorJson("Falta el id", 400, "MISSING_ID");
  try {
    if (meetingId) await deleteMeeting(meetingId);
    else await deleteProspect(id);
    return okJson({ deleted: true });
  } catch (error) {
    return routeError("prospects", "016/017", error);
  }
}
