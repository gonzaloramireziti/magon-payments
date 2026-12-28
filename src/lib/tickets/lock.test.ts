import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const db: { ticket: Row; users: Row[]; beforeUpdate: (() => void) | null } = { ticket: {}, users: [], beforeUpdate: null };

// Doble mínimo de Supabase: aplica los filtros sobre las filas en memoria, también en el update.
function from(table: string) {
  let changes: Row | null = null;
  const filters: Array<[string, unknown]> = [];
  const builder = {
    select: () => builder,
    insert: async () => ({ error: null }),
    update: (values: Row) => ((changes = values), builder),
    eq: (column: string, value: unknown) => (filters.push([column, value]), builder),
    is: (column: string, value: unknown) => (filters.push([column, value]), builder),
    maybeSingle: async () => {
      if (changes) db.beforeUpdate?.();
      const rows = table === "tickets" ? [db.ticket] : db.users;
      const row = rows.find((r) => filters.every(([column, value]) => r[column] === value));
      if (row && changes) Object.assign(row, changes);
      return { data: row ? { ...row } : null, error: null };
    },
  };
  return builder;
}

vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdmin: () => ({ from }) }));
vi.mock("@/lib/notify/service", () => ({ notifyEvent: vi.fn(), notifyReporterStatus: vi.fn() }));

const { updateTicket } = await import("./service");
const as = (userId: string | null) => ({ userId, name: userId ?? "API", email: null });

describe("bloqueo del ticket tomado", () => {
  beforeEach(() => {
    db.users = [
      { id: "ana", name: "Ana", active: true },
      { id: "beto", name: "Beto", active: true },
      { id: "caro", name: "Caro", active: true },
    ];
    db.ticket = { id: "t1", status: "analysis", urgency: "low", labels: [], assignee_id: null };
    db.beforeUpdate = null;
  });

  it("un ticket libre se puede tomar", async () => {
    await updateTicket("t1", { assigneeId: "ana" }, as("ana"));
    expect(db.ticket.assignee_id).toBe("ana");
  });

  it.each([
    ["tomarlo", "beto", "beto"],
    ["pasárselo a un tercero", "caro", "beto"],
    ["soltarlo", null, "beto"],
    ["reasignarlo sin usuario (acceso de emergencia o API)", "beto", null],
  ])("si lo tiene otra persona, nadie más puede %s", async (_action, assigneeId, actorId) => {
    db.ticket.assignee_id = "ana";
    await expect(updateTicket("t1", { assigneeId, status: "ready" }, as(actorId))).rejects.toMatchObject({
      code: "TICKET_TAKEN",
      statusCode: 409,
    });
    expect(db.ticket).toMatchObject({ assignee_id: "ana", status: "analysis" });
  });

  it.each([["beto"], [null]])("quien lo tiene puede pasarlo o soltarlo (%s)", async (assigneeId) => {
    db.ticket.assignee_id = "ana";
    await updateTicket("t1", { assigneeId }, as("ana"));
    expect(db.ticket.assignee_id).toBe(assigneeId);
  });

  it("si dos lo toman a la vez, gana el primero", async () => {
    db.beforeUpdate = () => (db.ticket.assignee_id = "ana");
    await expect(updateTicket("t1", { assigneeId: "beto" }, as("beto"))).rejects.toMatchObject({ code: "TICKET_TAKEN" });
    expect(db.ticket.assignee_id).toBe("ana");
  });

  it("si el responsable está dado de baja, se puede tomar", async () => {
    db.users[0].active = false;
    db.ticket.assignee_id = "ana";
    await updateTicket("t1", { assigneeId: "beto" }, as("beto"));
    expect(db.ticket.assignee_id).toBe("beto");
  });

  it("los demás cambios no se bloquean", async () => {
    db.ticket.assignee_id = "ana";
    await updateTicket("t1", { status: "ready" }, as("beto"));
    expect(db.ticket.status).toBe("ready");
  });
});
