import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { notify } from "@/lib/env";
import { notifyDiscord } from "@/lib/notify/service";
import { ticketLink } from "@/lib/notify/prefs";

/**
 * Tickets demorados (migración 018): cuando un ticket lleva 2 horas abierto sin resolverse, avisa
 * por Discord a su responsable (o a los administradores si no tiene) y al canal del equipo si está
 * configurado. Una sola vez por ticket. «Esperando al cliente» no cuenta: la pelota la tiene el cliente.
 */

export const STALE_AFTER_MINUTES = 120;
// Estados que todavía dependen del equipo.
export const STALE_STATUSES = ["new", "analysis", "ready", "in_progress", "testing"] as const;

const STATUS_LABEL: Record<string, string> = {
  new: "Nuevo",
  analysis: "En análisis",
  ready: "Listo para hacer",
  in_progress: "En desarrollo",
  testing: "Para probar",
};
const URGENCY_LABEL: Record<string, string> = { low: "baja", medium: "media", high: "alta", critical: "crítica" };

export type StaleTicket = {
  id: string;
  number: number;
  title: string;
  urgency: string;
  status: string;
  created_at: string;
  client_name: string;
  assignee_name: string | null;
};

/** «2 h 15 min» */
export function elapsedLabel(fromIso: string, now: Date = new Date()): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - new Date(fromIso).getTime()) / 60_000));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? (m ? `${h} h ${m} min` : `${h} h`) : `${m} min`;
}

export function buildStaleTicketAlert(ticket: StaleTicket, panelUrl = "", now: Date = new Date()): string {
  return [
    `⚠️ **Ticket #${ticket.number} lleva ${elapsedLabel(ticket.created_at, now)} sin resolver** · ${ticket.client_name}`,
    ticket.title,
    `${STATUS_LABEL[ticket.status] ?? ticket.status} · urgencia ${URGENCY_LABEL[ticket.urgency] ?? ticket.urgency} · ${
      ticket.assignee_name ? `responsable: ${ticket.assignee_name}` : "sin responsable"
    }`,
    panelUrl ? ticketLink(panelUrl, ticket.id) : null,
  ]
    .filter(Boolean)
    .join("\n");
}

type Row = Omit<StaleTicket, "client_name" | "assignee_name"> & {
  assignee_id: string | null;
  clients: { name: string } | null;
  admin_users: { name: string } | null;
};

export async function runStaleTicketAlerts(): Promise<{ sent: number; tickets: number }> {
  const supabase = getSupabaseAdmin();
  const cutoff = new Date(Date.now() - STALE_AFTER_MINUTES * 60_000).toISOString();
  const { data, error } = await supabase
    .from("tickets")
    .select("id,number,title,urgency,status,created_at,assignee_id,clients(name),admin_users:assignee_id(name)")
    .is("stale_notified_at", null)
    .in("status", [...STALE_STATUSES])
    .lte("created_at", cutoff)
    .order("created_at", { ascending: true })
    .limit(50);
  if (error) throw error;
  let sent = 0;
  const rows = (data ?? []) as unknown as Row[];
  for (const row of rows) {
    const ticket: StaleTicket = {
      id: row.id,
      number: row.number,
      title: row.title,
      urgency: row.urgency,
      status: row.status,
      created_at: row.created_at,
      client_name: row.clients?.name ?? "-",
      assignee_name: row.admin_users?.name ?? null,
    };
    sent += await notifyDiscord("ticket_stale", buildStaleTicketAlert(ticket, notify.panelUrl), {
      userIds: row.assignee_id ? [row.assignee_id] : undefined,
      ticketId: row.id,
    });
    // Se marca aunque nadie tenga Discord: no se reintenta cada 10 minutos.
    await supabase.from("tickets").update({ stale_notified_at: new Date().toISOString() }).eq("id", row.id);
  }
  return { sent, tickets: rows.length };
}
