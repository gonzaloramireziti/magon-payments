import type { NextRequest } from "next/server";
import { requireActor } from "@/lib/admin/access";
import { getAdminSession } from "@/lib/admin/auth";
import { errorJson, okJson } from "@/lib/http";
import { marketingSetup, searchFootage, speak } from "@/lib/marketing/media";
import {
  advancePublishing,
  approveAndPublish,
  attachVideo,
  createIdea,
  deleteIdea,
  generate,
  getIdea,
  listIdeas,
  updateIdea,
  uploadUrl,
} from "@/lib/marketing/service";
import { readJson, routeError } from "@/lib/route";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const fail = (error: unknown) => routeError("marketing", "022", error);

// GET ?id=<idea> | ?status=selected → ideas y qué servicios están configurados.
export async function GET(request: NextRequest) {
  const actor = await requireActor(request, "manage");
  if (actor instanceof Response) return actor;
  const params = request.nextUrl.searchParams;
  try {
    const id = params.get("id");
    if (id) return okJson({ idea: await getIdea(id) });
    return okJson({ ideas: await listIdeas(params.get("status")), setup: marketingSetup() });
  } catch (error) {
    return fail(error);
  }
}

// POST { action, ... }:
//   generate { topic?, count? } · create { title, scenes, caption, hashtags, facts }
//   upload { id } → URL firmada · attach { id, path, credits? } · publish { id } · advance { id }
//   footage { query } · voice { text, previous?, next? } (para la skill crear-video)
export async function POST(request: NextRequest) {
  const actor = await requireActor(request, "manage");
  if (actor instanceof Response) return actor;
  try {
    const body = await readJson(request);
    switch (body.action) {
      case "generate":
        return okJson({ ideas: await generate(actor, body) });
      case "create":
        return okJson({ idea: await createIdea(actor, body) });
      case "upload":
        return okJson({ upload: await uploadUrl(body.id) });
      case "attach":
        return okJson({ idea: await attachVideo(body) });
      case "publish":
        // La aprobación es de una persona con sesión en el panel: la API key (la skill) no publica.
        if (!getAdminSession(request)) return errorJson("La publicación se aprueba desde el panel", 403, "NEEDS_PERSON");
        return okJson({ idea: await approveAndPublish(actor, body.id) });
      case "advance":
        return okJson({ idea: await advancePublishing(body.id) });
      case "footage":
        return okJson({ videos: await searchFootage(body.query) });
      case "voice":
        return okJson({ speech: await speak(body) });
      default:
        return errorJson("Acción inválida", 400, "INVALID_ACTION");
    }
  } catch (error) {
    return fail(error);
  }
}

// PATCH { id, status } para moverla, o { id, title?, scenes?, caption?, hashtags?, facts? } para editarla.
export async function PATCH(request: NextRequest) {
  const actor = await requireActor(request, "manage");
  if (actor instanceof Response) return actor;
  try {
    const { id, ...changes } = await readJson(request);
    return okJson({ idea: await updateIdea(id, changes) });
  } catch (error) {
    return fail(error);
  }
}

export async function DELETE(request: NextRequest) {
  const actor = await requireActor(request, "manage");
  if (actor instanceof Response) return actor;
  try {
    await deleteIdea(request.nextUrl.searchParams.get("id"));
    return okJson({ deleted: true });
  } catch (error) {
    return fail(error);
  }
}
