import { describe, expect, it, vi } from "vitest";
import { PDFDocument } from "pdf-lib";

type Row = Record<string, unknown>;
const db: Record<string, Row | null> = { prospects: null, reminders: null, clients: null };
const filters: Array<[string, string, unknown]> = [];

// Query builder mínimo: cada tabla devuelve la fila que fija el test y anota los filtros.
function query(table: string) {
  const builder = {
    select: () => builder,
    eq: (column: string, value: unknown) => {
      filters.push([table, column, value]);
      return builder;
    },
    maybeSingle: () => Promise.resolve({ data: db[table], error: null }),
  };
  return builder;
}

vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdmin: () => ({ from: query }) }));

const { buildQuote, contactLines, parseQuoteRequest, QuoteError } = await import("./service");
const { buildQuotePdf, quoteHeadline } = await import("./quotePdf");
const { INVOICE_ISSUER } = await import("@/lib/billing/config");

const BASE = { points: ["Panel de administración", "Hosting incluido"], currency: "USD", monthlyPrice: 120 };

function codeOf(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (error) {
    return error instanceof QuoteError ? error.code : "OTHER";
  }
}

describe("parseQuoteRequest", () => {
  it("acepta un prospecto con reunión y sin precio de desarrollo", () => {
    const req = parseQuoteRequest({
      ...BASE,
      recipient: { type: "prospect", prospectId: " 11111111-1111-4111-8111-111111111111 ", meetingId: "22222222-2222-4222-8222-222222222222" },
      points: ["  uno  ", "", 3, "dos"],
      developmentPrice: "",
    });
    expect(req.recipient).toEqual({ type: "prospect", prospectId: "11111111-1111-4111-8111-111111111111", meetingId: "22222222-2222-4222-8222-222222222222" });
    expect(req.points).toEqual(["uno", "dos"]);
    expect(req.developmentPrice).toBeNull();
    expect(req.monthlyPrice).toBe(120);
    expect(req.title).toBeNull();
  });

  it("acepta un cliente con precio de desarrollo como texto", () => {
    const req = parseQuoteRequest({ ...BASE, recipient: { type: "client", clientId: "33333333-3333-4333-8333-333333333333" }, developmentPrice: "1500.555", title: " App " });
    expect(req.recipient).toEqual({ type: "client", clientId: "33333333-3333-4333-8333-333333333333" });
    expect(req.developmentPrice).toBe(1500.56);
    expect(req.title).toBe("App");
  });

  it("exige el precio mensual", () => {
    const recipient = { type: "client", clientId: "33333333-3333-4333-8333-333333333333" };
    expect(codeOf(() => parseQuoteRequest({ ...BASE, recipient, monthlyPrice: undefined }))).toBe("MISSING_MONTHLY_PRICE");
    expect(codeOf(() => parseQuoteRequest({ ...BASE, recipient, monthlyPrice: "" }))).toBe("MISSING_MONTHLY_PRICE");
    expect(codeOf(() => parseQuoteRequest({ ...BASE, recipient, monthlyPrice: 0 }))).toBe("INVALID_PRICE");
    expect(codeOf(() => parseQuoteRequest({ ...BASE, recipient, monthlyPrice: "abc" }))).toBe("INVALID_PRICE");
  });

  it("toma el desarrollo en 0 como sin desarrollo", () => {
    const recipient = { type: "client", clientId: "33333333-3333-4333-8333-333333333333" };
    expect(parseQuoteRequest({ ...BASE, recipient, developmentPrice: 0 }).developmentPrice).toBeNull();
    expect(parseQuoteRequest({ ...BASE, recipient, developmentPrice: "0" }).developmentPrice).toBeNull();
  });

  it("rechaza ids que no son uuid", () => {
    expect(codeOf(() => parseQuoteRequest({ ...BASE, recipient: { type: "client", clientId: "c-1" } }))).toBe("INVALID_ID");
    expect(codeOf(() => parseQuoteRequest({ ...BASE, recipient: { type: "prospect", prospectId: "11111111-1111-4111-8111-111111111111", meetingId: "x" } }))).toBe("INVALID_ID");
  });

  it("rechaza un precio de desarrollo inválido", () => {
    const recipient = { type: "client", clientId: "33333333-3333-4333-8333-333333333333" };
    expect(codeOf(() => parseQuoteRequest({ ...BASE, recipient, developmentPrice: -5 }))).toBe("INVALID_PRICE");
  });

  it("exige destinatario, puntos y moneda válida", () => {
    expect(codeOf(() => parseQuoteRequest({ ...BASE }))).toBe("MISSING_RECIPIENT");
    expect(codeOf(() => parseQuoteRequest({ ...BASE, recipient: { type: "prospect" } }))).toBe("MISSING_RECIPIENT");
    expect(codeOf(() => parseQuoteRequest({ ...BASE, recipient: { type: "client" } }))).toBe("MISSING_RECIPIENT");
    const recipient = { type: "client", clientId: "33333333-3333-4333-8333-333333333333" };
    expect(codeOf(() => parseQuoteRequest({ ...BASE, recipient, points: ["  "] }))).toBe("MISSING_POINTS");
    expect(codeOf(() => parseQuoteRequest({ ...BASE, recipient, points: Array(41).fill("x") }))).toBe("TOO_MANY_POINTS");
    expect(codeOf(() => parseQuoteRequest({ ...BASE, recipient, currency: "EUR" }))).toBe("INVALID_CURRENCY");
  });
});

describe("contactLines", () => {
  it("no imprime correos, solo teléfono u otros contactos", () => {
    expect(contactLines("+54 9 11 2345-6789", "hola@laespiga.com.ar", null, "@laespiga")).toEqual(["+54 9 11 2345-6789", "@laespiga"]);
  });
});

describe("quoteHeadline", () => {
  it("muestra el mensual y, si hay, el desarrollo", () => {
    expect(quoteHeadline({ currency: "USD", monthlyPrice: 700, developmentPrice: null })).toBe("USD 700.00 por mes");
    expect(quoteHeadline({ currency: "ARS", monthlyPrice: 150000, developmentPrice: 2500000 })).toBe(
      "ARS 150,000.00 por mes · ARS 2,500,000.00 de desarrollo"
    );
  });
});

describe("buildQuote", () => {
  it("arma el PDF de un prospecto con la fecha de su reunión", async () => {
    filters.length = 0;
    db.prospects = { name: "Panadería La Espiga", phone: "+54 9 11 2345-6789", alt_contact: null, project_title: "Tienda online" };
    db.reminders = { due_at: "2026-12-10T13:00:00Z" };
    const { bytes, filename } = await buildQuote(
      { ...BASE, recipient: { type: "prospect", prospectId: "11111111-1111-4111-8111-111111111111", meetingId: "22222222-2222-4222-8222-222222222222" } },
      new Date("2026-12-16T15:00:00Z")
    );
    expect(filename).toBe("Presupuesto-Panaderia-La-Espiga-2026-12-16.pdf");
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-");
    // La reunión tiene que ser del prospecto elegido.
    expect(filters).toContainEqual(["reminders", "prospect_id", "11111111-1111-4111-8111-111111111111"]);
  });

  it("rechaza una reunión que no es del prospecto", async () => {
    db.prospects = { name: "X", phone: "1", alt_contact: null, project_title: "Y" };
    db.reminders = null;
    await expect(
      buildQuote({ ...BASE, recipient: { type: "prospect", prospectId: "11111111-1111-4111-8111-111111111111", meetingId: "44444444-4444-4444-8444-444444444444" } })
    ).rejects.toMatchObject({ code: "MEETING_NOT_FOUND", statusCode: 404 });
  });

  it("arma el PDF de un cliente existente y avisa si no existe", async () => {
    db.clients = { name: "MULTIMARCA AUTOSPORT SA", email: "info@autosport.com.ar", phone: null, service_description: null };
    const { filename } = await buildQuote(
      { ...BASE, developmentPrice: 3000, recipient: { type: "client", clientId: "33333333-3333-4333-8333-333333333333" } },
      new Date("2026-12-16T15:00:00Z")
    );
    expect(filename).toBe("Presupuesto-MULTIMARCA-AUTOSPORT-SA-2026-12-16.pdf");

    db.clients = null;
    await expect(buildQuote({ ...BASE, recipient: { type: "client", clientId: "55555555-5555-4555-8555-555555555555" } })).rejects.toMatchObject({
      code: "CLIENT_NOT_FOUND",
    });
  });
});

describe("buildQuotePdf", () => {
  const data = {
      issueDate: "2026-12-16",
      currency: "USD",
      recipient: { name: "Cliente", lines: [] },
      title: null,
      meetingDate: null,
      developmentPrice: 1000,
      monthlyPrice: 100,
      monthlyDescription: "Servicio mensual",
      issuer: INVOICE_ISSUER,
    };

  it("pasa a otra hoja cuando los puntos no entran en una", async () => {
    const one = await PDFDocument.load(await buildQuotePdf({ ...data, points: ["Uno", "Dos"] }));
    expect(one.getPageCount()).toBe(1);
    const long = "Punto largo que ocupa varias líneas en la hoja del presupuesto. ".repeat(6);
    const many = await PDFDocument.load(await buildQuotePdf({ ...data, points: Array(40).fill(long) }));
    expect(many.getPageCount()).toBeGreaterThan(1);
  });

  it("parte las palabras que no entran en una línea (URLs largas)", async () => {
    const url = "https://example.com/" + "a".repeat(900);
    const doc = await PDFDocument.load(await buildQuotePdf({ ...data, points: [url], recipient: { name: "Cliente\ncon salto", lines: [] } }));
    expect(doc.getPageCount()).toBe(1);
  });
});
