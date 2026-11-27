import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdmin: () => ({}) }));

const { convertExtra, sumByPeriod, invoiceAmountWithExtras, extraLine } = await import("./extras");

describe("extras de la factura", () => {
  it("convierte USD a ARS con la cotización", () => {
    expect(convertExtra(4, 300, "USD", "ARS", 1200)).toEqual({ amount: 1_440_000, rate: 1200 });
  });
  it("convierte ARS a USD", () => {
    expect(convertExtra(1, 100_000, "ARS", "USD", 1250)).toEqual({ amount: 80, rate: 1250 });
  });
  it("misma moneda no usa cotización", () => {
    expect(convertExtra(3, 300, "USD", "USD", 0)).toEqual({ amount: 900, rate: null });
  });
  it("sin cotización no convierte", () => {
    expect(() => convertExtra(1, 300, "USD", "ARS", 0)).toThrow(/cotización/);
  });
  it("suma por período", () => {
    const sums = sumByPeriod([
      { period: "2026-11", amount: 300 },
      { period: "2026-11", amount: "600" },
      { period: "2026-10", amount: 300 },
    ]);
    expect(sums.get("2026-11")).toBe(900);
    expect(sums.get("2026-10")).toBe(300);
  });
  it("recalcula la factura sobre el abono, sin acumular extras viejos", () => {
    // Abono 1000 + extras 600 → se cargan más y ahora son 900.
    expect(invoiceAmountWithExtras(1600, 600, 900)).toBe(1900);
    expect(invoiceAmountWithExtras(1900, 900, 0)).toBe(1000);
  });
  it("la línea de la factura suma exacto el monto del extra", () => {
    const line = extraLine(
      { description: "Sorteo", quantity: 4, unit_amount: 300, currency: "USD", exchange_rate: 1200, amount: 1_440_000 },
      "ARS",
      "noviembre 2026"
    );
    expect(line.quantity * line.unitAmount).toBe(1_440_000);
    expect(line.detail).toContain("4 × USD300.00");
    const odd = extraLine(
      { description: "Extra", quantity: 3, unit_amount: 100, currency: "ARS", exchange_rate: 1250, amount: 0.24 },
      "USD",
      "noviembre 2026"
    );
    expect(odd.quantity * odd.unitAmount).toBeCloseTo(0.24);
  });
});
