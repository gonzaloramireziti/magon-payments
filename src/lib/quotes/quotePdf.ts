// Presupuesto en PDF (carta) con la misma estética que la factura de Magon Software LLC:
// misma tipografía, barra superior, encabezado, bloques de emisor y destinatario, tabla y pie.
// Se arma al vuelo con lo que se carga en el panel: no se guarda ningún documento.
import { PDFDocument, type PDFFont, type PDFPage } from "pdf-lib";
import {
  BLACK,
  GRAY,
  LETTER,
  MARGIN,
  MUTED,
  RIGHT,
  RULE,
  embedInterFonts,
  invoiceDate,
  invoiceMoney,
  rule,
  text,
  wrap as wrapWords,
  type Fonts,
  type InvoiceIssuer,
} from "@/lib/billing/invoicePdf";

export type QuoteData = {
  issueDate: string; // YYYY-MM-DD
  currency: string;
  recipient: { name: string; lines: string[] };
  title: string | null;
  meetingDate: string | null; // YYYY-MM-DD de la reunión de la que sale el presupuesto
  points: string[];
  developmentPrice: number | null; // opcional, pago único
  monthlyPrice: number; // obligatorio
  monthlyDescription: string;
  issuer: InvoiceIssuer;
};

// Cuántos caracteres del principio entran en el ancho (al menos uno). Medir es caro y crece con el
// largo, así que primero acota duplicando y por mitades, con un margen de un cuerpo de letra porque el
// kerning puede achicar apenas el ancho al sumar una letra; recién ahí retrocede de a un carácter.
function cutPoint(value: string, font: PDFFont, size: number, maxWidth: number): number {
  const exceeds = (length: number, limit: number) => font.widthOfTextAtSize(value.slice(0, length), size) > limit;
  const max = Math.max(1, value.length - 1);
  let low = 1;
  let high = 2;
  while (high < max && !exceeds(high, maxWidth + size)) {
    low = high;
    high *= 2;
  }
  high = Math.min(high, max);
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (exceeds(middle, maxWidth + size)) high = middle;
    else low = middle;
  }
  let cut = high;
  while (cut > 1 && exceeds(cut, maxWidth)) cut--;
  return cut;
}

// Como el wrap de la factura, pero además parte las palabras que solas no entran (URLs, dominios).
function wrap(value: string, font: PDFFont, size: number, maxWidth: number): string[] {
  return wrapWords(value, font, size, maxWidth).flatMap((line) => {
    if (font.widthOfTextAtSize(line, size) <= maxWidth) return [line];
    const pieces: string[] = [];
    let current = "";
    for (const word of line.split(" ")) {
      let rest = current ? `${current} ${word}` : word;
      while (font.widthOfTextAtSize(rest, size) > maxWidth) {
        const cut = cutPoint(rest, font, size, maxWidth);
        pieces.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      current = rest;
    }
    pieces.push(current);
    return pieces;
  });
}

// Una sola línea: sin saltos ni tabulaciones (el pie y los encabezados se dibujan en un renglón).
function oneLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

const CONTENT_BOTTOM = 715; // debajo empieza el pie
const CONTINUED_TOP = 40; // primera línea de las páginas siguientes

// "ARS 410,000.00": como la factura, pero con la moneda separada del monto.
export function quoteMoney(amount: number, currency: string): string {
  return `${currency} ${invoiceMoney(amount, "")}`;
}

// "USD 700.00 por mes · USD 3,000.00 de desarrollo".
export function quoteHeadline(data: Pick<QuoteData, "currency" | "monthlyPrice" | "developmentPrice">): string {
  const monthly = `${quoteMoney(data.monthlyPrice, data.currency)} por mes`;
  return data.developmentPrice !== null
    ? `${monthly} · ${quoteMoney(data.developmentPrice, data.currency)} de desarrollo`
    : monthly;
}

function newPage(doc: PDFDocument): PDFPage {
  const page = doc.addPage([LETTER.width, LETTER.height]);
  page.drawRectangle({ x: 0, y: LETTER.height - 4, width: LETTER.width, height: 4, color: BLACK });
  return page;
}

export async function buildQuotePdf(data: QuoteData): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Presupuesto ${oneLine(data.recipient.name)}`);
  doc.setAuthor(data.issuer.name);
  const fonts: Fonts = await embedInterFonts(doc);
  const { regular, medium, semibold } = fonts;
  const body = { font: regular, size: 9 };
  const headline = quoteHeadline(data);
  const recipientName = oneLine(data.recipient.name);

  let page = newPage(doc);
  let top = 0;
  // Pasa a una hoja nueva si lo que sigue no entra en la actual.
  const ensure = (height: number) => {
    if (top + height > CONTENT_BOTTOM) {
      page = newPage(doc);
      top = CONTINUED_TOP;
    }
  };

  // Encabezado.
  text(page, "Presupuesto", MARGIN, 30.6, { font: semibold, size: 18 });
  text(page, data.issuer.name, RIGHT, 30.6, { font: semibold, size: 18, color: GRAY, align: "right" });

  const meta: Array<[string, string]> = [["Fecha de emisión", invoiceDate(data.issueDate)]];
  if (data.meetingDate) meta.push(["Reunión", invoiceDate(data.meetingDate)]);
  meta.forEach(([label, value], i) => {
    text(page, label, MARGIN, 69.3 + i * 13.5, { font: medium, size: 9 });
    text(page, value, 130.5, 69.3 + i * 13.5, body);
  });

  // Emisor y destinatario.
  text(page, data.issuer.name, MARGIN, 124.8, { font: semibold, size: 9 });
  [...data.issuer.addressLines, data.issuer.phone].filter(Boolean).forEach((line, i) => {
    text(page, line, MARGIN, 141.3 + i * 13.5, body);
  });
  text(page, "Preparado para", 250.8, 124.8, { font: semibold, size: 9 });
  [recipientName, ...data.recipient.lines.map(oneLine)]
    .filter(Boolean)
    .flatMap((line) => wrap(line, regular, 9, RIGHT - 250.8))
    .slice(0, 6)
    .forEach((line, i) => text(page, line, 250.8, 141.3 + i * 13.5, body));

  // Sin precio arriba: los montos van en la tabla y en el resumen. El título, si hay, ocupa el
  // lugar del titular de la factura con su misma tipografía.
  top = 230.7;
  if (data.title) {
    for (const piece of wrap(data.title, semibold, 13.5, RIGHT - MARGIN)) {
      text(page, piece, MARGIN, top, { font: semibold, size: 13.5 });
      top += 18;
    }
    top += 24.5;
  } else {
    top = 240;
  }

  // Puntos a considerar.
  ensure(15 + 18);
  text(page, "Puntos a considerar", MARGIN, top, { font: regular, size: 7.5 });
  rule(page, top + 14.8, MARGIN, RIGHT, 0.7, BLACK);
  top += 20.3;
  const bulletIndent = 12;
  for (const point of data.points) {
    const lines = wrap(point, regular, 9, RIGHT - MARGIN - bulletIndent);
    ensure(Math.min(lines.length, 3) * 13.5);
    text(page, "•", MARGIN, top, body);
    for (const piece of lines) {
      ensure(13.5);
      text(page, piece, MARGIN + bulletIndent, top, body);
      top += 13.5;
    }
    top += 4;
  }

  // Precios: el desarrollo (opcional) es un pago único; el servicio mensual siempre está.
  const head = { font: regular, size: 7.5 };
  const rows: Array<{ description: string; detail: string; amount: number }> = [];
  if (data.developmentPrice !== null) {
    rows.push({ description: "Desarrollo", detail: "Pago único", amount: data.developmentPrice });
  }
  rows.push({ description: data.monthlyDescription, detail: "Abono mensual", amount: data.monthlyPrice });
  const amounts = rows.map((r) => quoteMoney(r.amount, data.currency));
  const amountWidth = Math.max(regular.widthOfTextAtSize("Importe", 7.5), ...amounts.map((a) => regular.widthOfTextAtSize(a, 9)));
  const descWidth = Math.min(420, RIGHT - amountWidth - 30 - MARGIN);

  top += 16;
  // Encabezado más la primera fila, para que el encabezado no quede solo al pie de la hoja.
  ensure(20.3 + wrap(rows[0].description, regular, 9, descWidth).length * 13.5 + 12);
  text(page, "Descripción", MARGIN, top, head);
  text(page, "Importe", RIGHT, top, { ...head, align: "right" });
  rule(page, top + 14.8, MARGIN, RIGHT, 0.7, BLACK);
  top += 20.3;
  rows.forEach((row, i) => {
    const lines = wrap(row.description, regular, 9, descWidth);
    ensure(lines.length * 13.5 + 12);
    text(page, amounts[i], RIGHT, top, { ...body, align: "right" });
    for (const piece of lines) {
      text(page, piece, MARGIN, top, body);
      top += 13.5;
    }
    text(page, row.detail, MARGIN, top, { font: regular, size: 7.5, color: MUTED });
    top += 16;
  });

  // Resumen como los totales de la factura: no se suman, porque uno es único y el otro mensual.
  const totals: Array<[string, string, boolean]> = [];
  if (data.developmentPrice !== null) {
    totals.push(["Desarrollo (pago único)", quoteMoney(data.developmentPrice, data.currency), false]);
  }
  totals.push(["Total mensual", quoteMoney(data.monthlyPrice, data.currency), true]);
  top += 11.8;
  ensure(totals.length * 14.2);
  for (const [label, value, strong] of totals) {
    rule(page, top - 1.8, 306, RIGHT, 0.75, RULE);
    const font = strong ? semibold : regular;
    text(page, label, 306, top, { font, size: 9 });
    text(page, value, RIGHT, top, { font, size: 9, align: "right" });
    top += 14.2;
  }

  // Pie en cada hoja, con el total de hojas.
  const pages = doc.getPages();
  const full = `Presupuesto · ${recipientName} · ${headline}`;
  const footer = regular.widthOfTextAtSize(full, 7.5) <= RIGHT - MARGIN - 80 ? full : `Presupuesto · ${headline}`;
  pages.forEach((p, i) => {
    rule(p, 731.2, MARGIN, RIGHT, 0.8, RULE);
    text(p, footer, MARGIN, 746.7, { font: regular, size: 7.5 });
    text(p, `Página ${i + 1} de ${pages.length}`, RIGHT, 746.7, { font: regular, size: 7.5, align: "right" });
  });

  return doc.save();
}
