import { describe, expect, it, vi } from "vitest";

// Los módulos de servicio importan Supabase al cargarse: acá solo se prueban sus funciones puras.
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdmin: () => ({}) }));

const { can, permissionsFor, isRole } = await import("./admin/roles");
const { alertThreshold, nextState, daysBetween } = await import("./infra/service");
const { elapsedMinutes } = await import("./time/service");
const { isTicketStatus, resolvedAtFor } = await import("./tickets/policy");
const { buildReportText } = await import("./reports/clientReport");
const { parseDuration, duration } = await import("../app/admin/lib/time");

describe("roles", () => {
  it("solo el admin ve la plata y administra", () => {
    expect(can("admin", "finance")).toBe(true);
    expect(can("dev", "finance")).toBe(false);
    expect(can("soporte", "manage")).toBe(false);
  });
  it("desarrollo usa bóveda y agente; soporte no", () => {
    expect(permissionsFor("dev")).toEqual(["vault", "agent"]);
    expect(can("soporte", "vault")).toBe(false);
    expect(can("soporte", "agent")).toBe(false);
  });
  it("valida los roles", () => {
    expect(isRole("dev")).toBe(true);
    expect(isRole("root")).toBe(false);
  });
});

describe("horas", () => {
  it.each([
    ["1:30", 90],
    ["2", 120],
    ["1.5", 90],
    ["1,5", 90],
    ["45", 45],
    ["45m", 45],
    ["2h", 120],
    ["1h 15m", 75],
    ["3 horas", 180],
    ["0", null],
    ["25h", null],
    ["abc", null],
  ])("«%s» son %s minutos", (input, expected) => {
    expect(parseDuration(input)).toBe(expected);
  });
  it("muestra la duración", () => {
    expect(duration(90)).toBe("1 h 30 min");
    expect(duration(60)).toBe("1 h");
    expect(duration(5)).toBe("5 min");
  });
  it("el cronómetro guarda al menos 1 minuto y como mucho 24 h", () => {
    const now = Date.parse("2026-11-16T12:00:00Z");
    expect(elapsedMinutes("2026-11-16T11:59:50Z", now)).toBe(1);
    expect(elapsedMinutes("2026-11-16T10:30:00Z", now)).toBe(90);
    expect(elapsedMinutes("2026-11-10T00:00:00Z", now)).toBe(1440);
  });
});

describe("vencimientos", () => {
  it("avisa a los 30, 7, 1 y 0 días, una vez por umbral", () => {
    expect(alertThreshold(45, null)).toBeNull();
    expect(alertThreshold(30, null)).toBe(30);
    expect(alertThreshold(20, 30)).toBeNull();
    expect(alertThreshold(7, 30)).toBe(7);
    expect(alertThreshold(3, null)).toBe(7);
    expect(alertThreshold(1, 7)).toBe(1);
    expect(alertThreshold(0, 1)).toBe(0);
    expect(alertThreshold(0, 0)).toBeNull();
    expect(alertThreshold(-1, null)).toBeNull();
  });
  it("cuenta días entre fechas", () => {
    expect(daysBetween("2026-11-16", "2026-12-16")).toBe(30);
    expect(daysBetween("2026-11-16", "2026-11-15")).toBe(-1);
  });
});

describe("monitoreo", () => {
  it("una falla aislada no lo marca caído; dos seguidas sí", () => {
    expect(nextState({ status: "up", fail_count: 0 }, false)).toEqual({ status: "up", fail_count: 1, changed: null });
    expect(nextState({ status: "up", fail_count: 1 }, false)).toEqual({ status: "down", fail_count: 2, changed: "down" });
  });
  it("mientras sigue caído no vuelve a avisar", () => {
    expect(nextState({ status: "down", fail_count: 4 }, false).changed).toBeNull();
  });
  it("al volver avisa una vez y reinicia el contador", () => {
    expect(nextState({ status: "down", fail_count: 4 }, true)).toEqual({ status: "up", fail_count: 0, changed: "up" });
    expect(nextState({ status: null, fail_count: 0 }, true).changed).toBeNull();
  });
});

describe("tickets", () => {
  it("«Esperando al cliente» es un estado válido y no cierra el ticket", () => {
    expect(isTicketStatus("waiting")).toBe(true);
    expect(resolvedAtFor("waiting", null, "2026-11-16T00:00:00Z")).toBeNull();
    expect(resolvedAtFor("done", null, "2026-11-16T00:00:00Z")).toBe("2026-11-16T00:00:00Z");
  });
});

describe("resumen mensual al cliente", () => {
  const base = {
    client: { id: "c1", name: "Carpoint", email: null },
    period: "2026-10",
    periodLabel: "octubre 2026",
    resolved: [{ number: 12, title: "Exportar a Excel", type: "feature", status: "done", channel: "default", created_at: "", resolved_at: "" }],
    opened: [],
    inProgress: [],
    incidents: [],
    minutes: 150,
    projects: [{ name: "Turnos", status: "in_progress", done: 1, total: 3, due_date: null }],
  };
  it("lista lo resuelto, los proyectos y las horas, sin datos internos", () => {
    const text = buildReportText(base);
    expect(text).toContain("Hola Carpoint");
    expect(text).toContain("#12 Exportar a Excel");
    expect(text).toContain("Turnos (en curso · 1/3 etapas)");
    expect(text).toContain("2,5 h");
    expect(text).toContain("Sin caídas");
  });
});

describe("prospectos", async () => {
  const { parseProspect, leadNotesFor } = await import("./prospects/service");
  const base = { name: " Juan Pérez ", projectTitle: "Landing page para su negocio", source: "instagram", phone: "11 5555-5555" };

  it("arma el alta con los campos obligatorios", () => {
    const values = parseProspect(base);
    expect(values.name).toBe("Juan Pérez");
    expect(values.project_title).toBe("Landing page para su negocio");
    expect(values.phone).toBe("11 5555-5555");
    expect(values.alt_contact).toBeNull();
  });
  it("pide teléfono u otro contacto", () => {
    expect(() => parseProspect({ ...base, phone: "  " })).toThrow(/teléfono u otro/);
    expect(parseProspect({ ...base, phone: "", altContact: "@juanperez" }).alt_contact).toBe("@juanperez");
  });
  it("en una edición mira cómo queda el registro completo", () => {
    expect(() => parseProspect({ phone: "" }, { phone: "11", alt_contact: null })).toThrow(/teléfono u otro/);
    expect(parseProspect({ phone: "" }, { phone: "11", alt_contact: "a@b.com" })).toEqual({ phone: null });
  });
  it("valida fuente e interés", () => {
    expect(() => parseProspect({ ...base, source: "tiktok" })).toThrow(/fuente/);
    expect(() => parseProspect({ ...base, interestLevel: "altísimo" })).toThrow(/interés/);
    expect(parseProspect({ ...base, interestLevel: "" }).interest_level).toBeNull();
  });
  it("el cliente que recomendó solo queda si la fuente es «recomendado»", () => {
    expect(parseProspect({ ...base, source: "referral", referredByClientId: "c1" }).referred_by_client_id).toBe("c1");
    expect(parseProspect({ ...base, source: "web", referredByClientId: "c1" }).referred_by_client_id).toBeNull();
  });
  it("pasa los datos a las notas del lead", () => {
    const notes = leadNotesFor({ project_title: "App", alt_contact: "@x", interest_level: "high", referred_by_name: "Acme", notes: "Llamar a la tarde" });
    expect(notes).toBe("Proyecto: App\nOtro contacto: @x\nInterés: Alto\nRecomendado por: Acme\n\nLlamar a la tarde");
  });
});

describe("reuniones", async () => {
  const { parseMeeting, meetingSummary, normalizeUrl } = await import("./agenda/meeting");

  it("presencial con dirección opcional, sin plataforma ni link", () => {
    expect(parseMeeting({ meetingMode: "in_person", location: " Av. Corrientes 1234 ", platform: "zoom", meetingUrl: "zoom.us/j/1" })).toEqual({
      meeting_mode: "in_person",
      location: "Av. Corrientes 1234",
      platform: null,
      meeting_url: null,
    });
    expect(parseMeeting({ meetingMode: "in_person" }).location).toBeNull();
  });
  it("virtual exige plataforma; el link es opcional y se completa", () => {
    expect(() => parseMeeting({ meetingMode: "virtual" })).toThrow(/por dónde/);
    expect(() => parseMeeting({ meetingMode: "virtual", platform: "teams" })).toThrow(/por dónde/);
    const m = parseMeeting({ meetingMode: "virtual", platform: "meet", meetingUrl: "meet.google.com/abc-defg-hij", location: "x" });
    expect(m).toEqual({ meeting_mode: "virtual", location: null, platform: "meet", meeting_url: "https://meet.google.com/abc-defg-hij" });
    expect(parseMeeting({ meetingMode: "virtual", platform: "whatsapp", meetingUrl: "" }).meeting_url).toBeNull();
  });
  it("rechaza links inválidos y modos desconocidos", () => {
    expect(() => normalizeUrl("no es un link")).toThrow(/link/);
    expect(() => parseMeeting({ meetingMode: "telepatía" })).toThrow(/presencial o virtual/);
  });
  it("sin modo es un recordatorio común", () => {
    expect(parseMeeting({ meetingMode: null }).meeting_mode).toBeNull();
  });
  it("resume dónde es para el aviso", () => {
    expect(meetingSummary({ meeting_mode: "in_person", location: "Oficina", platform: null, meeting_url: null })).toBe("Presencial · Oficina");
    expect(meetingSummary({ meeting_mode: "virtual", location: null, platform: "discord", meeting_url: null })).toBe("Discord");
    expect(meetingSummary({ meeting_mode: "virtual", location: null, platform: "zoom", meeting_url: "https://zoom.us/j/1" })).toBe("Zoom · https://zoom.us/j/1");
    expect(meetingSummary({ meeting_mode: null, location: null, platform: null, meeting_url: null })).toBeNull();
  });
});

describe("alertas de Discord", async () => {
  const { buildMeetingPreAlert } = await import("./agenda/meeting");
  const { buildStaleTicketAlert, elapsedLabel } = await import("./tickets/staleAlerts");

  it("reunión en 1 hora con hora de Argentina, lugar y link", () => {
    const text = buildMeetingPreAlert(
      {
        title: "Reunión con Juan",
        due_at: "2026-11-27T18:00:00.000Z",
        notes: null,
        about: "Juan Pérez",
        meeting_mode: "virtual",
        location: null,
        platform: "meet",
        meeting_url: "https://meet.google.com/abc",
      },
      "https://panel.magon.ar/"
    );
    expect(text).toBe(
      "⏳ **En 1 hora:** Reunión con Juan (15:00 hs)\nJuan Pérez\n🎥 Google Meet · https://meet.google.com/abc\nhttps://panel.magon.ar/admin#inicio"
    );
  });
  it("presencial muestra la dirección", () => {
    const text = buildMeetingPreAlert({
      title: "Visita",
      due_at: "2026-11-27T13:30:00.000Z",
      notes: "Llevar la propuesta",
      about: null,
      meeting_mode: "in_person",
      location: "Av. Corrientes 1234",
      platform: null,
      meeting_url: null,
    });
    expect(text).toBe("⏳ **En 1 hora:** Visita (10:30 hs)\n📍 Presencial · Av. Corrientes 1234\nLlevar la propuesta");
  });
  it("cuánto lleva un ticket", () => {
    const now = new Date("2026-11-27T15:15:00Z");
    expect(elapsedLabel("2026-11-27T13:00:00Z", now)).toBe("2 h 15 min");
    expect(elapsedLabel("2026-11-27T13:15:00Z", now)).toBe("2 h");
    expect(elapsedLabel("2026-11-27T15:05:00Z", now)).toBe("10 min");
  });
  it("ticket demorado con responsable o sin él", () => {
    const now = new Date("2026-11-27T15:00:00Z");
    const ticket = {
      id: "t1",
      number: 42,
      title: "No carga el login",
      urgency: "high",
      status: "in_progress",
      created_at: "2026-11-27T13:00:00Z",
      client_name: "Acme",
      assignee_name: "Gonzalo",
    };
    expect(buildStaleTicketAlert(ticket, "https://panel.magon.ar", now)).toBe(
      "⚠️ **Ticket #42 lleva 2 h sin resolver** · Acme\nNo carga el login\nEn desarrollo · urgencia alta · responsable: Gonzalo\nhttps://panel.magon.ar/admin?ticket=t1"
    );
    expect(buildStaleTicketAlert({ ...ticket, assignee_name: null }, "", now)).toContain("sin responsable");
  });
});
