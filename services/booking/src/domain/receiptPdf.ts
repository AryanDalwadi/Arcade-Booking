import PDFDocument from 'pdfkit';
import { formatRupees, refundReasonLabel, type ReceiptSnapshot } from './snapshot';

type PdfDocument = {
  documentNumber: string;
  kind: 'BILL' | 'CREDIT_NOTE';
  issuedAt: string;
  amountCents: number;
  currency: string;
};

type Pdf = InstanceType<typeof PDFDocument>;

const zone = 'Asia/Kolkata';
const ink = '#16161f';
const muted = '#5c5c70';
const line = '#e4e4ec';
const paper = '#f6f6f8';
const header = '#14141f';

function when(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('en-IN', { timeZone: zone, dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function methodLabel(method: ReceiptSnapshot['method']): string {
  if (method === 'RAZORPAY') return 'Razorpay';
  if (method === 'SIMULATED') return 'Simulated checkout';
  return '';
}

export function renderReceiptPdf(document: PdfDocument, snapshot: ReceiptSnapshot): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({ size: 'A4', margin: 40, compress: false });
    const chunks: Buffer[] = [];
    pdf.on('data', (chunk: Buffer) => chunks.push(chunk));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);
    drawReceipt(pdf, document, snapshot);
    pdf.end();
  });
}

function drawReceipt(pdf: Pdf, document: PdfDocument, snapshot: ReceiptSnapshot): void {
  const credit = document.kind === 'CREDIT_NOTE';
  const left = 40;
  const right = pdf.page.width - 40;
  const width = right - left;
  pdf.rect(0, 0, pdf.page.width, 92).fill(header);
  pdf.fillColor('#ffffff').fontSize(11).text('NEON ARCADE', left, 24, { lineBreak: false });
  pdf.fontSize(22).text(credit ? 'Credit note' : 'Receipt', left, 44, { lineBreak: false });
  pdf.fontSize(11).text(document.documentNumber, left, 28, { width, align: 'right', lineBreak: false });
  pdf.fontSize(9).fillColor('#c8c8d4').text(`Booking ${snapshot.bookingNumber}`, left, 48, { width, align: 'right', lineBreak: false });
  pdf.text(when(document.issuedAt), left, 62, { width, align: 'right', lineBreak: false });

  let y = 112;
  pdf.fontSize(8).fillColor(muted).text('BILL TO', left, y, { lineBreak: false });
  const venueX = left + width / 2;
  if (snapshot.venue?.name) pdf.text('VENUE', venueX, y, { lineBreak: false });
  y += 16;
  pdf.fontSize(12).fillColor(ink).text(snapshot.billTo.name, left, y, { width: width / 2 - 16 });
  const afterName = pdf.y;
  pdf.fontSize(10).fillColor(muted).text(snapshot.billTo.email, left, afterName, { width: width / 2 - 16 });
  const afterBill = pdf.y;
  if (snapshot.venue?.name) {
    pdf.fontSize(12).fillColor(ink).text(snapshot.venue.name, venueX, y, { width: width / 2 });
    const place = [snapshot.venue.mall, snapshot.venue.address, snapshot.venue.city].filter((part) => part.trim()).join(', ');
    pdf.fontSize(10).fillColor(muted);
    if (place) pdf.text(place, venueX, pdf.y, { width: width / 2 });
    if (snapshot.venue.phone.trim()) pdf.text(snapshot.venue.phone, venueX, pdf.y, { width: width / 2 });
  }
  y = Math.max(afterBill, pdf.y) + 18;

  const guests = snapshot.guestCount ? ` · ${snapshot.guestCount} guests` : '';
  pdf.roundedRect(left, y, width, 28, 4).fill(paper);
  pdf.fillColor(ink).fontSize(10).text(
    `Visit  ${when(snapshot.startAt)}  ·  ${snapshot.durationMinutes} min${guests}`,
    left + 12,
    y + 8,
    { width: width - 24, lineBreak: false },
  );
  y += 46;

  if (!credit) {
    y = drawTable(pdf, snapshot, document, left, right, width, y);
  } else {
    if (snapshot.relatedDocumentNumber) {
      pdf.fontSize(10).fillColor(muted).text('Against bill', left, y, { lineBreak: false });
      pdf.fillColor(ink).text(snapshot.relatedDocumentNumber, left + 90, y, { lineBreak: false });
      y += 18;
    }
    pdf.fillColor(muted).text('Reason', left, y, { lineBreak: false });
    pdf.fillColor(ink).text(refundReasonLabel(snapshot.refundReason), left + 90, y, { lineBreak: false });
    y += 28;
    y = drawTax(pdf, snapshot, left, width, y);
    y = drawTotal(pdf, left, width, y, 'Amount refunded', formatRupees(document.amountCents));
  }

  pdf.fontSize(8).fillColor(muted).text(
    'This receipt records the payment already taken. It is not a tax invoice.',
    left,
    pdf.page.height - 48,
    { width, align: 'center', lineBreak: false },
  );
}

function drawTable(
  pdf: Pdf,
  snapshot: ReceiptSnapshot,
  document: PdfDocument,
  left: number,
  right: number,
  width: number,
  y: number,
): number {
  const qtyX = left + 268;
  const rateX = left + 318;
  const amountX = left + 418;
  pdf.rect(left, y, width, 22).fill(paper);
  pdf.fontSize(8).fillColor(muted);
  pdf.text('DESCRIPTION', left + 8, y + 7, { lineBreak: false });
  pdf.text('QTY', qtyX, y + 7, { width: 40, align: 'right', lineBreak: false });
  pdf.text('RATE', rateX, y + 7, { width: 90, align: 'right', lineBreak: false });
  pdf.text('AMOUNT', amountX, y + 7, { width: right - amountX - 8, align: 'right', lineBreak: false });
  y += 30;
  for (const line of snapshot.lines) {
    pdf.fontSize(10).fillColor(ink);
    const nameHeight = pdf.heightOfString(line.name, { width: 250 });
    pdf.text(line.name, left + 8, y, { width: 250 });
    pdf.text(String(line.quantity), qtyX, y, { width: 40, align: 'right', lineBreak: false });
    pdf.text(formatRupees(line.unitCents), rateX, y, { width: 90, align: 'right', lineBreak: false });
    pdf.text(formatRupees(line.totalCents), amountX, y, { width: right - amountX - 8, align: 'right', lineBreak: false });
    y += Math.max(nameHeight, 12) + 8;
    pdf.moveTo(left, y - 4).lineTo(right, y - 4).strokeColor(lineColor()).lineWidth(0.5).stroke();
  }
  y += 6;
  y = discountRow(pdf, left, amountX, right, y, snapshot.promotionName, snapshot.promotionCents);
  y = discountRow(pdf, left, amountX, right, y, snapshot.couponCode, snapshot.couponCents);
  if (snapshot.loyaltyCents > 0) {
    y = moneyRow(pdf, left, amountX, right, y, `Points ${snapshot.loyaltyPoints}`, formatRupees(-snapshot.loyaltyCents));
  }
  y = drawTax(pdf, snapshot, left, width, y);
  y += 8;
  y = drawTotal(pdf, left, width, y, 'Amount collected', formatRupees(document.amountCents));
  const method = methodLabel(snapshot.method);
  if (method) {
    pdf.fontSize(10).fillColor(muted).text('Method', left, y, { lineBreak: false });
    pdf.fillColor(ink).text(method, left + 90, y, { lineBreak: false });
    y += 16;
  }
  if (snapshot.reference) {
    pdf.fontSize(10).fillColor(muted).text('Reference', left, y, { lineBreak: false });
    pdf.fillColor(ink).text(snapshot.reference, left + 90, y, { width: width - 90 });
    y = pdf.y + 8;
  }
  return y;
}

function taxPercent(bps?: number) {
  if (typeof bps !== 'number' || !Number.isFinite(bps)) return '';
  const percent = bps / 100;
  return `${Number.isInteger(percent) ? percent.toFixed(0) : percent.toFixed(2)}%`;
}

function taxRateLabel(name: string, bps?: number) {
  const percent = taxPercent(bps);
  return percent ? `${name} ${percent}` : name;
}

function drawTax(pdf: Pdf, snapshot: ReceiptSnapshot, left: number, width: number, y: number): number {
  if (!snapshot.tax) return y;
  const amountX = left + 418;
  const right = left + width;
  pdf.fontSize(10).fillColor(ink).text('Test tax breakdown', left, y, { lineBreak: false });
  y += 16;
  pdf.fontSize(8).fillColor(muted).text('This is not a GST invoice.', left, y, { lineBreak: false });
  y += 16;
  y = moneyRow(pdf, left, amountX, right, y, 'Taxable amount', formatRupees(snapshot.tax.taxablePaise));
  const gstRate = taxPercent(snapshot.tax.gstRateBps);
  pdf.fontSize(8).fillColor(muted).text(`${gstRate ? `GST ${gstRate}` : 'GST'} applies to this taxable amount after discounts.`, left, y, { lineBreak: false });
  y += 16;
  if (snapshot.tax.intraState) {
    y = moneyRow(pdf, left, amountX, right, y, taxRateLabel('CGST', snapshot.tax.cgstRateBps), formatRupees(snapshot.tax.cgstPaise));
    y = moneyRow(pdf, left, amountX, right, y, taxRateLabel('SGST', snapshot.tax.sgstRateBps), formatRupees(snapshot.tax.sgstPaise));
  } else {
    y = moneyRow(pdf, left, amountX, right, y, taxRateLabel('IGST', snapshot.tax.igstRateBps), formatRupees(snapshot.tax.igstPaise));
  }
  return y;
}

function lineColor(): string {
  return line;
}

function discountRow(pdf: Pdf, left: number, amountX: number, right: number, y: number, label: string | null, cents: number): number {
  if (cents <= 0) return y;
  return moneyRow(pdf, left, amountX, right, y, label ?? 'Discount', formatRupees(-cents));
}

function moneyRow(pdf: Pdf, left: number, amountX: number, right: number, y: number, label: string, amount: string): number {
  pdf.fontSize(10).fillColor(muted).text(label, left + 8, y, { width: 240, lineBreak: false });
  pdf.fillColor(ink).text(amount, amountX, y, { width: right - amountX - 8, align: 'right', lineBreak: false });
  return y + 18;
}

function drawTotal(pdf: Pdf, left: number, width: number, y: number, label: string, amount: string): number {
  pdf.roundedRect(left + width - 250, y, 250, 32, 4).fill(header);
  pdf.fillColor('#ffffff').fontSize(10).text(label, left + width - 238, y + 10, { width: 120, lineBreak: false });
  pdf.fontSize(11).text(amount, left + width - 130, y + 9, { width: 118, align: 'right', lineBreak: false });
  return y + 48;
}
