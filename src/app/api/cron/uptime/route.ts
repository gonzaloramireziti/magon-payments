import type { NextRequest } from "next/server";
import { isCronRequest } from "@/lib/cron";
import { runUptimeChecks } from "@/lib/infra/service";
import { runMeetingPreAlerts, runReminderAlerts } from "@/lib/agenda/service";
import { runOutreachReminder } from "@/lib/outreach/service";
import { runStaleTicketAlerts } from "@/lib/tickets/staleAlerts";
import { isMissingTable } from "@/lib/tickets/service";
import { errorJson, okJson } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// Cron frecuente: monitoreo de caídas, recordatorios de la agenda y alertas de Discord (reunión en
// 1 hora, ticket 2 horas sin resolver) y aviso de la mañana de Primer contacto. Lo llama el workflow
// «Monitoreo» de GitHub cada 10 minutos (y Vercel una vez por día, de respaldo).
async function run(request: NextRequest) {
  if (!isCronRequest(request)) return errorJson("No autorizado", 401, "UNAUTHORIZED");
  const [uptime, reminders, meetingsSoon, staleTickets, outreach] = await Promise.all([
    runUptimeChecks().catch((error) => failure("uptime", error, "014")),
    runReminderAlerts().catch((error) => failure("reminders", error, "015")),
    runMeetingPreAlerts().catch((error) => failure("meetingsSoon", error, "018")),
    runStaleTicketAlerts().catch((error) => failure("staleTickets", error, "018")),
    runOutreachReminder().catch((error) => failure("outreach", error, "024")),
  ]);
  return okJson({ uptime, reminders, meetingsSoon, staleTickets, outreach });
}

function failure(task: string, error: unknown, migration: string) {
  // 42703: falta una columna (p. ej. todavía no corrieron la 018).
  if (isMissingTable(error) || (error as { code?: string } | null)?.code === "42703") return { skipped: `Falta la migración ${migration}` };
  console.error(`[cron/uptime] ${task}`, error);
  return { error: (error as Error).message };
}

export const GET = run;
export const POST = run;
