import type { NextRequest } from "next/server";
import { requireActor } from "@/lib/admin/access";
import { buildQuote } from "@/lib/quotes/service";
import { readJson, routeError } from "@/lib/route";

export const dynamic = "force-dynamic";

// POST { recipient: { type: "prospect", prospectId, meetingId? } | { type: "client", clientId },
//        title?, points: string[], currency, developmentPrice?, monthlyPrice } → presupuesto en PDF.
export async function POST(request: NextRequest) {
  const actor = await requireActor(request, "manage");
  if (actor instanceof Response) return actor;
  try {
    const { bytes, filename } = await buildQuote(await readJson(request));
    return new Response(Buffer.from(bytes), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename="${filename}"`,
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    return routeError("quotes", "016/017", error);
  }
}
