import { NextResponse, type NextRequest } from "next/server";
import { getClientKeyFromRequest } from "@/lib/guards/requireSubscription";
import { paidInvoiceReceipt } from "@/lib/billing/invoices";
import { NoticeError } from "@/lib/billing/notices";
import { errorJson } from "@/lib/http";

export const dynamic = "force-dynamic";

// Comprobante de una factura paga, con el formato de factura de Magon Software LLC.
export async function GET(request: NextRequest) {
  const clientKey = getClientKeyFromRequest(request);
  const params = new URL(request.url).searchParams;
  const invoiceId = params.get("invoiceId");
  const period = params.get("period");

  if (!clientKey) return errorJson("Falta la KEY del cliente", 400, "MISSING_KEY");
  if (!invoiceId && !period) {
    return errorJson("Falta invoiceId o period", 400, "MISSING_INVOICE");
  }

  try {
    const { bytes, filename } = await paidInvoiceReceipt(clientKey, { invoiceId, period });
    return new NextResponse(Buffer.from(bytes), {
      status: 200,
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename="${filename}"`,
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    if (error instanceof NoticeError) return errorJson(error.message, error.statusCode, error.code);
    console.error("[api/receipts]", error);
    return errorJson("No se pudo generar el comprobante", 500, "RECEIPT_ERROR");
  }
}
