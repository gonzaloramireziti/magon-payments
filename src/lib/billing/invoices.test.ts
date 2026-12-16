import { describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const db: { client: Row | null; invoice: Row | null; count: number } = { client: null, invoice: null, count: 1 };

// Query builder mínimo: cada tabla devuelve la fila que fija el test.
function query(table: string) {
  const builder = {
    select: () => builder,
    eq: () => builder,
    lte: () => builder,
    order: () => Promise.resolve({ data: [], error: null }),
    maybeSingle: () =>
      Promise.resolve({ data: table === "clients" ? db.client : db.invoice, error: null }),
    then: (resolve: (value: unknown) => unknown) => resolve({ count: db.count, error: null }),
  };
  return builder;
}

vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdmin: () => ({ from: query }) }));

const { paidInvoiceReceipt } = await import("./invoices");

const CLIENT = {
  id: "5f2c1a9e-0000-4000-8000-000000000000",
  client_key: "autosport",
  name: "MULTIMARCA AUTOSPORT SA",
  email: "info@autosport.com.ar",
  service_type: "recurring",
  service_description: "Servicio mensual de mantenimiento del sistema CarPoint (ERP).",
};

const PAID = {
  id: "inv-1",
  period: "2026-10",
  amount: 700,
  extras_amount: 0,
  currency: "USD",
  due_date: "2026-11-20",
  status: "paid",
  paid_at: "2026-11-10T15:00:00Z",
};

describe("comprobante del portal (factura paga)", () => {
  it("genera la factura en PDF con el número del cliente", async () => {
    db.client = CLIENT;
    db.invoice = PAID;
    db.count = 1;
    const { bytes, filename } = await paidInvoiceReceipt("autosport", { invoiceId: "inv-1" });
    expect(filename).toMatch(/^Factura-[0-9A-Z]{8}-0001\.pdf$/);
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-");
    if (process.env.RECEIPT_SAMPLE) {
      const { writeFileSync } = await import("node:fs");
      writeFileSync(process.env.RECEIPT_SAMPLE, bytes);
    }
  });

  it("rechaza una factura que no está paga", async () => {
    db.client = CLIENT;
    db.invoice = { ...PAID, status: "pending", paid_at: null };
    await expect(paidInvoiceReceipt("autosport", { period: "2026-10" })).rejects.toMatchObject({
      code: "INVOICE_NOT_PAID",
      statusCode: 409,
    });
  });

  it("cliente o factura inexistentes devuelven 404", async () => {
    db.client = null;
    await expect(paidInvoiceReceipt("nadie", { invoiceId: "x" })).rejects.toMatchObject({ code: "CLIENT_NOT_FOUND" });
    db.client = CLIENT;
    db.invoice = null;
    await expect(paidInvoiceReceipt("autosport", { invoiceId: "x" })).rejects.toMatchObject({
      code: "INVOICE_NOT_FOUND",
      statusCode: 404,
    });
  });
});
